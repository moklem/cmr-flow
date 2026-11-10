import type { Job } from 'pg-boss';
import { z } from 'zod';
import { log, summarizeError } from '@/lib/log';
import { dispatchDelivery } from '@/lib/webhooks/dispatch';

const payload = z.object({ deliveryId: z.string().min(1), attempt: z.number().int().min(1) });

/**
 * pg-boss handler for the `webhook` queue. HTTP outcomes are recorded inside dispatchDelivery and
 * every error is swallowed here after logging: the queue has retryLimit 0, so a rejected handler
 * would only mark the job failed, and the app schedule (D-14) is the one retry mechanism. A claim
 * left behind by a crash is recovered by the one-minute sweep.
 */
export async function webhookHandler(jobs: Job<object>[]): Promise<void> {
  for (const job of jobs) {
    const parsed = payload.safeParse(job.data);
    if (!parsed.success) {
      log.error({ jobId: job.id }, 'webhook job with an invalid payload, dropping');
      continue;
    }
    const { deliveryId, attempt } = parsed.data;
    try {
      const outcome = await dispatchDelivery(deliveryId, attempt);
      log.debug({ deliveryId, attempt, outcome }, 'webhook job done');
    } catch (err) {
      log.error({ deliveryId, attempt, err: summarizeError(err) }, 'webhook dispatch failed unexpectedly');
    }
  }
}
