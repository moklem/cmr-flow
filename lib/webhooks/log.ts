import type { PrismaClient } from '@/generated/prisma/client';
import { prisma } from '@/lib/db';
import { MAX_ATTEMPTS } from '@/lib/webhooks/schedule';

/** Delivery log for the admin page (D-10, ROADMAP criterion 5): every delivery with every attempt. */

export const DEFAULT_LOG_LIMIT = 50;
export const MAX_LOG_LIMIT = 200;

export type DeliveryStatus = 'delivered' | 'failed' | 'pending';

export type DeliveryAttemptView = {
  attemptNo: number;
  at: string;
  status: number | null;
  durationMs: number;
  error: string | null;
};

export type DeliveryView = {
  id: string;
  createdAt: string;
  event: string;
  cmrId: string | null;
  /** Receipt number of the record, null when the delivery has no record or it is gone. */
  publicId: string | null;
  /** Host and path only: a query string could carry a token. */
  target: string;
  status: DeliveryStatus;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  attemptLog: DeliveryAttemptView[];
};

/** `host + pathname`, never the query string, fragment or credentials. */
export function redactTarget(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return '';
  }
}

export async function listDeliveries(
  opts: { limit?: number } = {},
  db: PrismaClient = prisma,
): Promise<DeliveryView[]> {
  const requested = Number.isFinite(opts.limit) ? Math.trunc(opts.limit as number) : DEFAULT_LOG_LIMIT;
  const take = Math.min(MAX_LOG_LIMIT, Math.max(1, requested));

  const rows = await db.webhookDelivery.findMany({
    take,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      createdAt: true,
      event: true,
      cmrId: true,
      attempts: true,
      nextAttemptAt: true,
      deliveredAt: true,
      failedAt: true,
      lastError: true,
      subscription: { select: { url: true } },
      attemptLog: {
        orderBy: { attemptNo: 'asc' },
        select: { attemptNo: true, at: true, status: true, durationMs: true, error: true },
      },
    },
  });

  const cmrIds = [...new Set(rows.map((r) => r.cmrId).filter((v): v is string => !!v))];
  const records = cmrIds.length
    ? await db.cmrRecord.findMany({ where: { id: { in: cmrIds } }, select: { id: true, publicId: true } })
    : [];
  const publicIdById = new Map(records.map((r) => [r.id, r.publicId]));

  return rows.map((r) => {
    const status: DeliveryStatus = r.deliveredAt ? 'delivered' : r.failedAt ? 'failed' : 'pending';
    return {
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      event: r.event,
      cmrId: r.cmrId,
      publicId: r.cmrId ? (publicIdById.get(r.cmrId) ?? null) : null,
      target: redactTarget(r.subscription.url),
      status,
      attempts: r.attempts,
      maxAttempts: MAX_ATTEMPTS,
      nextAttemptAt: status === 'pending' && r.nextAttemptAt ? r.nextAttemptAt.toISOString() : null,
      lastError: r.lastError,
      attemptLog: r.attemptLog.map((a) => ({
        attemptNo: a.attemptNo,
        at: a.at.toISOString(),
        status: a.status,
        durationMs: a.durationMs,
        error: a.error,
      })),
    };
  });
}
