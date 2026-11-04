import type { PrismaClient } from '@/generated/prisma/client';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { log } from '@/lib/log';

const DAY_MS = 86_400_000;

/**
 * Delete driver contacts that were neither updated nor used (a new capture from the same device
 * refreshes lastUsedAt) within `days`. Logs only the count, never a value. Returns the count.
 */
export async function purgeContacts(
  opts: { now?: Date; days?: number; db?: PrismaClient } = {},
): Promise<number> {
  const now = opts.now ?? new Date();
  const days = opts.days ?? env.CONTACT_RETENTION_DAYS;
  const db = opts.db ?? prisma;
  const cutoff = new Date(now.getTime() - days * DAY_MS);
  const { count } = await db.driverContact.deleteMany({
    where: { updatedAt: { lt: cutoff }, lastUsedAt: { lt: cutoff } },
  });
  if (count > 0) log.info({ count }, 'driver contacts purged after retention');
  return count;
}

export async function contactPurgeHandler(): Promise<void> {
  await purgeContacts();
}
