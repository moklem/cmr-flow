import type { Job } from 'pg-boss';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { failExtraction, runExtraction } from '@/lib/extraction/pipeline';
import { EXTRACT_RETRY_LIMIT } from '@/lib/jobs/queues';
import { log, summarizeError } from '@/lib/log';
import { scheduleRouteCheck } from '@/lib/route/record';

const payload = z.object({ cmrId: z.string().min(1) });

/**
 * pg-boss handler for the `extract` queue. A thrown error (timeout, network, 5xx) is rethrown so
 * pg-boss retries; on the last attempt the failure is written through the kernel and the job
 * completes normally, so the record never stays PROCESSING (FND-04).
 *
 * After a done extraction that linked an order, the route check is only ENQUEUED (D-05, D-23): a
 * slow provider can never delay or fail extraction, and an enqueue error is only logged.
 */
export async function extractHandler(jobs: Job<object>[]): Promise<void> {
  for (const job of jobs) {
    const parsed = payload.safeParse(job.data);
    if (!parsed.success) {
      log.error({ jobId: job.id }, 'extract job without a cmrId, dropping');
      continue;
    }
    const { cmrId } = parsed.data;
    let outcome: string;
    try {
      ({ outcome } = await runExtraction(cmrId, { signal: job.signal }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'extraction error';
      if (job.retryCount >= EXTRACT_RETRY_LIMIT) {
        log.warn({ cmrId, attempt: job.retryCount }, 'extract: last attempt failed, writing EXTRACTION_FAILED');
        await failExtraction(cmrId, message);
        continue;
      }
      log.warn({ cmrId, attempt: job.retryCount, message }, 'extract attempt failed, will retry');
      throw err;
    }
    if (outcome === 'done') await enqueueRouteCheck(cmrId);
  }
}

/** Outside the extraction try/catch: a failure here must never reach failExtraction. */
async function enqueueRouteCheck(cmrId: string): Promise<void> {
  try {
    const row = await prisma.cmrRecord.findUnique({ where: { id: cmrId }, select: { orderId: true } });
    if (row?.orderId) await scheduleRouteCheck(cmrId, 'extracted', row.orderId);
  } catch (err) {
    log.warn({ cmrId, err: summarizeError(err) }, 'route check enqueue failed after extraction');
  }
}
