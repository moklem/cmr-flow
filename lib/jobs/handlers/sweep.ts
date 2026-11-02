import { prisma } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { QUEUES } from '@/lib/jobs/queues';
import { log } from '@/lib/log';

const STUCK_AFTER_MS = 120_000;

export type SendExtract = (cmrId: string) => Promise<unknown>;

const defaultSend: SendExtract = async (cmrId) => {
  const boss = await getBoss();
  // Duplicates are harmless: runExtraction is idempotent through its eventKey.
  return boss.send(QUEUES.extract, { cmrId }, { singletonKey: cmrId, singletonSeconds: 120 });
};

/**
 * Re-enqueue records stuck in PROCESSING for more than 2 minutes (a Render Free sleep, a lost job,
 * a worker crash). Returns the cmrIds that were re-enqueued. FND-04, D-06.
 */
export async function sweepStuck(
  opts: { now?: Date; olderThanMs?: number; send?: SendExtract } = {},
): Promise<string[]> {
  const now = opts.now ?? new Date();
  const cutoff = new Date(now.getTime() - (opts.olderThanMs ?? STUCK_AFTER_MS));
  const send = opts.send ?? defaultSend;
  const stuck = await prisma.cmrRecord.findMany({
    where: { reviewStatus: 'PROCESSING', capturedAt: { lt: cutoff } },
    select: { id: true },
    orderBy: { capturedAt: 'asc' },
    take: 100,
  });
  for (const r of stuck) await send(r.id);
  if (stuck.length > 0) log.info({ count: stuck.length }, 'sweeper re-enqueued stuck records');
  return stuck.map((r) => r.id);
}

export async function sweepHandler(): Promise<void> {
  await sweepStuck();
}
