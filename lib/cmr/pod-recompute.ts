/**
 * Recompute Order.podStatus from the linked CmrRecords (FR-X-02). Called by the mutation kernel
 * inside its transaction, so the status can never diverge from the audit trail. Order rows are
 * locked FOR UPDATE in id order: two CMRs of one order serialize here (no lost update) and the
 * fixed order prevents deadlocks (T-02-11, RESEARCH Pitfall 13).
 */
import { Prisma, type PrismaClient } from '@/generated/prisma/client';
import { derivePodStatus } from '@/lib/cmr/pod';
import type { TxClient } from '@/lib/storage';

/**
 * Lock the Order rows in id order. The kernel calls this BEFORE it updates the CmrRecord: that
 * update takes a FOR KEY SHARE lock on the referenced Order row (foreign key), and taking the
 * stronger lock later from two transactions can deadlock.
 */
export async function lockOrdersTx(tx: TxClient, orderIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(orderIds)].sort();
  if (ids.length === 0) return ids;
  await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Order" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
  return ids;
}

export async function recomputePodStatusTx(tx: TxClient, orderIds: readonly string[]): Promise<void> {
  const ids = await lockOrdersTx(tx, orderIds);

  for (const id of ids) {
    const order = await tx.order.findUnique({ where: { id }, select: { podStatus: true } });
    if (!order) continue;
    const records = await tx.cmrRecord.findMany({
      where: { orderId: id },
      select: { captureMoment: true, stage: true, reviewStatus: true, pipelineState: true, flagCodes: true },
    });
    const next = derivePodStatus(records);
    if (next !== order.podStatus) {
      await tx.order.update({ where: { id }, data: { podStatus: next } });
    }
  }
}

/** Recompute every order that has linked records, one transaction per order (seed, demo reset). */
export async function backfillPodStatus(db: PrismaClient): Promise<number> {
  const rows = await db.cmrRecord.findMany({
    where: { orderId: { not: null } },
    select: { orderId: true },
    distinct: ['orderId'],
  });
  let n = 0;
  for (const { orderId } of rows) {
    if (!orderId) continue;
    await db.$transaction((tx) => recomputePodStatusTx(tx, [orderId]), { maxWait: 10_000, timeout: 20_000 });
    n += 1;
  }
  return n;
}
