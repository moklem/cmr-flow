import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { failExtraction } from '@/lib/extraction/pipeline';
import { getBoss } from '@/lib/jobs/boss';
import { QUEUES } from '@/lib/jobs/queues';
import { log, summarizeError } from '@/lib/log';
import { sweepDeliveries } from '@/lib/webhooks/dispatch';

const STUCK_AFTER_MS = 120_000;

export type SendExtract = (cmrId: string) => Promise<unknown>;

const defaultSend: SendExtract = async (cmrId) => {
  const boss = await getBoss();
  // Duplicates are harmless: runExtraction is idempotent through its eventKey.
  return boss.send(QUEUES.extract, { cmrId }, { singletonKey: cmrId, singletonSeconds: 120 });
};

/** `sweeps` and `lastSweepAt` live in the mutable CmrRecord.meta (no migration, not hashed). */
function sweepState(meta: unknown): { sweeps: number; lastSweepAt: number | null } {
  const m = (typeof meta === 'object' && meta !== null ? meta : {}) as { sweeps?: unknown; lastSweepAt?: unknown };
  const sweeps = typeof m.sweeps === 'number' && Number.isInteger(m.sweeps) && m.sweeps > 0 ? m.sweeps : 0;
  const last = typeof m.lastSweepAt === 'string' ? Date.parse(m.lastSweepAt) : NaN;
  return { sweeps, lastSweepAt: Number.isNaN(last) ? null : last };
}

/** Atomic counter bump in the jsonb column, guarded by PROCESSING so a finished record is untouched. */
async function recordSweep(cmrId: string, now: Date): Promise<boolean> {
  const rows = await prisma.$executeRaw`
    UPDATE "CmrRecord"
    SET "meta" = jsonb_set(
      jsonb_set("meta", '{sweeps}', to_jsonb(COALESCE(("meta"->>'sweeps')::int, 0) + 1)),
      '{lastSweepAt}', to_jsonb(${now.toISOString()}::text))
    WHERE "id" = ${cmrId} AND "reviewStatus" = 'PROCESSING'`;
  return rows > 0;
}

/**
 * Re-enqueue records stuck in PROCESSING for more than 2 minutes (a Render Free sleep, a lost job,
 * a worker crash). FND-04, D-06.
 *
 * Each re-enqueue is counted in `meta.sweeps`. A record that is still PROCESSING after
 * `maxSweeps` (env EXTRACT_MAX_SWEEPS, default 3) re-enqueues is not sent again: it is marked with
 * the usual extraction-failed outcome through the kernel (EXTRACTION_FAILED flag, NEEDS_REVIEW), so
 * a record that never completes cannot cost one model call every two minutes forever (WR-03).
 * A record is also left alone until the last sweep is itself older than the stuck window, so a
 * re-enqueued job that is legitimately running is not counted again.
 *
 * Returns the cmrIds that were re-enqueued.
 */
export async function sweepStuck(
  opts: {
    now?: Date;
    olderThanMs?: number;
    send?: SendExtract;
    maxSweeps?: number;
    fail?: (cmrId: string, reason: string) => Promise<unknown>;
  } = {},
): Promise<string[]> {
  const now = opts.now ?? new Date();
  const windowMs = opts.olderThanMs ?? STUCK_AFTER_MS;
  const cutoff = new Date(now.getTime() - windowMs);
  const send = opts.send ?? defaultSend;
  const maxSweeps = opts.maxSweeps ?? env.EXTRACT_MAX_SWEEPS;
  const fail = opts.fail ?? ((id: string, reason: string) => failExtraction(id, reason));
  const stuck = await prisma.cmrRecord.findMany({
    where: { reviewStatus: 'PROCESSING', capturedAt: { lt: cutoff } },
    select: { id: true, meta: true },
    orderBy: { capturedAt: 'asc' },
    take: 100,
  });
  const enqueued: string[] = [];
  let failed = 0;
  for (const r of stuck) {
    const { sweeps, lastSweepAt } = sweepState(r.meta);
    if (lastSweepAt !== null && lastSweepAt > cutoff.getTime()) continue;
    if (sweeps >= maxSweeps) {
      await fail(r.id, `stuck in PROCESSING after ${sweeps} sweeper re-enqueues`);
      failed += 1;
      continue;
    }
    if (!(await recordSweep(r.id, now))) continue;
    await send(r.id);
    enqueued.push(r.id);
  }
  if (enqueued.length > 0 || failed > 0) {
    log.info({ enqueued: enqueued.length, failed, maxSweeps }, 'sweeper handled stuck records');
  }
  return enqueued;
}

/**
 * Extraction sweep, then the webhook sweep. A failing webhook sweep is logged and never fails the
 * extraction sweep; an extraction failure still propagates after the webhook sweep has run.
 */
export async function sweepHandler(): Promise<void> {
  try {
    await sweepStuck();
  } finally {
    await sweepDeliveries().catch((err: unknown) => log.error({ err: summarizeError(err) }, 'webhook sweep failed'));
  }
}
