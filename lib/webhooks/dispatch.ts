/**
 * Webhook dispatcher (FR-API-03, D-12, D-14). The ONLY file that updates WebhookDelivery or creates
 * WebhookAttempt (kernel-guard allow-list); deliveries are created by the kernel outbox only.
 *
 * Flow per job {deliveryId, attempt}:
 *  1. claim: compare-and-set on `attempts` (exactly one worker sends attempt n, T-02-31)
 *  2. inactive or deleted subscription: close as failed
 *  3. SSRF check again at send time, a blocked URL is closed (no retry, T-02-27)
 *  4. send the stored body verbatim, signed at send time
 *  5. one transaction: WebhookAttempt row plus delivery update (T-02-29)
 *  6. after commit, enqueue the next attempt; a lost job is recovered by sweepDeliveries
 */
import type { PrismaClient } from '@/generated/prisma/client';
import { prisma } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { QUEUES } from '@/lib/jobs/queues';
import { log, summarizeError } from '@/lib/log';
import { MAX_ATTEMPTS, nextDelayS } from '@/lib/webhooks/schedule';
import { sendWebhook } from '@/lib/webhooks/send';
import { checkWebhookUrl } from '@/lib/webhooks/ssrf';

export type DispatchOutcome = 'delivered' | 'retry' | 'failed' | 'skipped';

export type DispatchDeps = {
  db?: PrismaClient;
  send?: typeof sendWebhook;
  enqueue?: (deliveryId: string, attempt: number, delayS: number) => Promise<void>;
  now?: () => Date;
  allowLocal?: boolean;
  timeoutMs?: number;
};

const ERROR_CAP = 1024;
const SWEEP_AFTER_MS = 120_000;
const SWEEP_BATCH = 100;

const defaultEnqueue = async (deliveryId: string, attempt: number, delayS: number): Promise<void> => {
  const boss = await getBoss();
  await boss.send(
    QUEUES.webhook,
    { deliveryId, attempt },
    { startAfter: delayS, retryLimit: 0, singletonKey: `${deliveryId}:${attempt}` },
  );
};

/** Raw NODE_ENV on purpose: the env schema defaults an unset NODE_ENV to development (SPEC 24.10 WR-08). */
const defaultAllowLocal = (): boolean => process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';

function bodyEventId(body: string | null, fallback: string): string {
  try {
    const id = (JSON.parse(body ?? '') as { id?: unknown }).id;
    return typeof id === 'string' ? id : fallback;
  } catch {
    return fallback;
  }
}

async function enqueueSafely(deps: DispatchDeps, deliveryId: string, attempt: number, delayS: number): Promise<void> {
  try {
    await (deps.enqueue ?? defaultEnqueue)(deliveryId, attempt, delayS);
  } catch (err) {
    // The delivery row says when the next attempt is due; the sweep re-enqueues it.
    log.warn({ err: summarizeError(err), deliveryId, attempt }, 'webhook retry enqueue failed, the sweep will recover it');
  }
}

export async function dispatchDelivery(deliveryId: string, attempt: number, deps: DispatchDeps = {}): Promise<DispatchOutcome> {
  const db = deps.db ?? prisma;
  const now = deps.now ?? (() => new Date());
  const allowLocal = deps.allowLocal ?? defaultAllowLocal();
  const send = deps.send ?? sendWebhook;

  // 1. compare-and-set claim
  const startedAt = now();
  const claimed = await db.webhookDelivery.updateMany({
    where: { id: deliveryId, attempts: attempt - 1, deliveredAt: null, failedAt: null },
    data: { attempts: attempt, lastAttemptAt: startedAt },
  });
  if (claimed.count === 0) return 'skipped';

  const closeFailed = async (error: string): Promise<DispatchOutcome> => {
    const at = now();
    await db.$transaction([
      db.webhookAttempt.create({ data: { deliveryId, attemptNo: attempt, at, durationMs: 0, status: null, error } }),
      db.webhookDelivery.update({
        where: { id: deliveryId },
        data: { failedAt: at, lastError: error, lastStatus: null, nextAttemptAt: null },
      }),
    ]);
    return 'failed';
  };

  const delivery = await db.webhookDelivery.findUnique({ where: { id: deliveryId }, include: { subscription: true } });
  // 2. subscription gone or switched off
  if (!delivery) return 'skipped';
  const sub = delivery.subscription;
  if (!sub.active || sub.deletedAt !== null) return closeFailed('subscription inactive');

  // 3. SSRF check at send time
  const check = checkWebhookUrl(sub.url, { allowLocal });
  if (!check.ok) return closeFailed(`SSRF_BLOCKED: ${check.reason}`);

  // 4. send the stored body verbatim
  const result = await send({
    url: check.url,
    body: delivery.body ?? JSON.stringify(delivery.payload),
    secret: sub.secret,
    event: delivery.event,
    eventId: bodyEventId(delivery.body, delivery.id),
    deliveryId: delivery.id,
    allowLocal,
    timeoutMs: deps.timeoutMs,
  });

  // 5. record the attempt and move the delivery on, in one transaction
  const ok = result.status !== null && result.status >= 200 && result.status < 300;
  const at = now();
  const error = ok
    ? null
    : (result.error ?? `HTTP ${result.status}${result.responseSnippet ? `: ${result.responseSnippet}` : ''}`).slice(0, ERROR_CAP);
  const delay = ok ? null : nextDelayS(attempt);
  await db.$transaction([
    db.webhookAttempt.create({
      data: { deliveryId, attemptNo: attempt, at, durationMs: result.durationMs, status: result.status, error },
    }),
    db.webhookDelivery.update({
      where: { id: deliveryId },
      data: ok
        ? { deliveredAt: at, lastStatus: result.status, lastError: null, nextAttemptAt: null }
        : {
            lastStatus: result.status,
            lastError: error,
            ...(delay === null
              ? { failedAt: at, nextAttemptAt: null }
              : { nextAttemptAt: new Date(at.getTime() + delay * 1000) }),
          },
    }),
  ]);
  if (ok) return 'delivered';
  if (delay === null) return 'failed';

  // 6. after commit; a lost job is recovered by the sweep
  await enqueueSafely(deps, deliveryId, attempt + 1, delay);
  return 'retry';
}

/**
 * Re-enqueue deliveries whose job was lost (D-14): not delivered, not failed, due more than 2 minutes
 * ago. `nextAttemptAt` moves forward so one row is not re-enqueued every minute. Returns the number enqueued.
 */
export async function sweepDeliveries(deps: DispatchDeps & { olderThanMs?: number } = {}): Promise<number> {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const cutoff = new Date(now.getTime() - (deps.olderThanMs ?? SWEEP_AFTER_MS));
  const rows = await db.webhookDelivery.findMany({
    where: { deliveredAt: null, failedAt: null, nextAttemptAt: { lt: cutoff } },
    select: { id: true, attempts: true },
    orderBy: { nextAttemptAt: 'asc' },
    take: SWEEP_BATCH,
  });
  let enqueued = 0;
  for (const r of rows) {
    if (r.attempts >= MAX_ATTEMPTS) {
      await db.webhookDelivery.updateMany({
        where: { id: r.id, deliveredAt: null, failedAt: null },
        data: { failedAt: now, nextAttemptAt: null, lastError: 'retries exhausted' },
      });
      continue;
    }
    // Moving nextAttemptAt only while it is still overdue keeps two sweeps from both enqueueing.
    const moved = await db.webhookDelivery.updateMany({
      where: { id: r.id, deliveredAt: null, failedAt: null, nextAttemptAt: { lt: cutoff } },
      data: { nextAttemptAt: now },
    });
    if (moved.count === 0) continue;
    try {
      await (deps.enqueue ?? defaultEnqueue)(r.id, r.attempts + 1, 0);
      enqueued += 1;
    } catch (err) {
      log.warn({ err: summarizeError(err), deliveryId: r.id }, 'sweep could not enqueue a webhook delivery');
    }
  }
  if (enqueued > 0) log.info({ enqueued }, 'webhook sweep re-enqueued deliveries');
  return enqueued;
}
