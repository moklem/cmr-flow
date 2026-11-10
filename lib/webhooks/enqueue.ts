/**
 * Post-commit enqueue of webhook delivery attempt 1. It only sends pg-boss jobs and writes no
 * rows, so it is not a second writer of the outbox (T-02-12). The outbox row is the source of
 * truth: if this fails, the delivery stays in the outbox for a later sweep.
 */
import { getBoss } from '@/lib/jobs/boss';
import { QUEUES } from '@/lib/jobs/queues';
import { log, summarizeError } from '@/lib/log';

export type SendFn = (queue: string, data: object, options: { retryLimit: number }) => Promise<unknown>;

async function defaultSend(queue: string, data: object, options: { retryLimit: number }): Promise<unknown> {
  const boss = await getBoss();
  return boss.send(queue, data, options);
}

/** Throws on failure; callers that must not fail use notifyDeliveries. */
export async function enqueueDeliveries(ids: string[], send: SendFn = defaultSend): Promise<void> {
  for (const deliveryId of ids) {
    // retryLimit 0 on every send: the queue exists with the default retryLimit and createQueue does
    // not change an existing queue; retries are scheduled by the dispatcher with its own backoff.
    await send(QUEUES.webhook, { deliveryId, attempt: 1 }, { retryLimit: 0 });
  }
}

/** Best effort: never throws, never touches pg-boss for an empty list (WR-06). */
export async function notifyDeliveries(ids: string[], send?: SendFn): Promise<void> {
  if (ids.length === 0) return;
  try {
    await enqueueDeliveries(ids, send);
  } catch (err) {
    log.warn({ err: summarizeError(err), count: ids.length }, 'webhook enqueue failed, the delivery stays in the outbox');
  }
}
