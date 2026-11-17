import type { PgBoss } from 'pg-boss';
import { env } from '@/lib/env';

export const QUEUES = {
  extract: 'extract',
  route: 'route',
  webhook: 'webhook',
  email: 'email',
  sweep: 'sweep',
  contactPurge: 'contact-purge',
} as const;

/** Retry limit of the extract queue; the handler uses it to detect the last attempt. */
export const EXTRACT_RETRY_LIMIT = 1;

/** Seconds between a failed extract attempt and its retry; with backoff it grows, so a 429 is not hammered. */
export const EXTRACT_RETRY_DELAY_SECONDS = 45;

/**
 * Options of the extract queue, derived from the per-call timeout (D-03, Pitfall 1).
 * A job may make two model calls (the in-process retry on unusable output), each up to the timeout,
 * so the expiry is 2 * timeout + 30 s for the database work around them: 150 s for the default 60 s.
 * An expiry below that would cut a legitimate slow job short and make pg-boss start a second one,
 * which would spend more of the 50 free requests per day.
 */
export function extractQueueOptions(timeoutMs: number) {
  return {
    expireInSeconds: 2 * Math.ceil(timeoutMs / 1000) + 30,
    retryLimit: EXTRACT_RETRY_LIMIT,
    retryDelay: EXTRACT_RETRY_DELAY_SECONDS,
    retryBackoff: true,
  } as const;
}

/** Retries are scheduled by the dispatcher; the HTTP timeout (10 s) stays below the expiry. */
export const WEBHOOK_QUEUE_OPTIONS = { expireInSeconds: 30, retryLimit: 0 } as const;

/** A check is at most 2 geocodes (8 s) plus 1 directions call (15 s), about 31 s; the expiry stays above that. */
export const ROUTE_QUEUE_OPTIONS = { expireInSeconds: 60, retryLimit: 1 } as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Idempotent: safe to call on every boot. `extract`, `route`, `webhook`, `sweep` and `contact-purge` have handlers; `email` does not yet. */
export async function ensureQueues(boss: PgBoss): Promise<void> {
  const extractOptions = extractQueueOptions(env.EXTRACTION_TIMEOUT_MS);
  await boss.createQueue(QUEUES.extract, extractOptions);
  await boss.createQueue(QUEUES.route, ROUTE_QUEUE_OPTIONS);
  await boss.createQueue(QUEUES.webhook, WEBHOOK_QUEUE_OPTIONS);
  await boss.createQueue(QUEUES.email);
  await boss.createQueue(QUEUES.sweep);
  await boss.createQueue(QUEUES.contactPurge);
  // createQueue does not change an existing queue (the deployed webhook queue has retryLimit 2), and
  // pg-boss must never retry a webhook job on its own: the app schedule owns retries (D-14).
  await boss.updateQueue(QUEUES.webhook, WEBHOOK_QUEUE_OPTIONS);
  // Same for route, which was created without options before this plan.
  await boss.updateQueue(QUEUES.route, ROUTE_QUEUE_OPTIONS);
  // And for extract: a deployed queue still has expireInSeconds 90 and no retry delay.
  await boss.updateQueue(QUEUES.extract, extractOptions);
}
