import type { PgBoss } from 'pg-boss';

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

/** Retries are scheduled by the dispatcher; the HTTP timeout (10 s) stays below the expiry. */
export const WEBHOOK_QUEUE_OPTIONS = { expireInSeconds: 30, retryLimit: 0 } as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Idempotent: safe to call on every boot. `extract`, `webhook`, `sweep` and `contact-purge` have handlers; `route` and `email` do not yet. */
export async function ensureQueues(boss: PgBoss): Promise<void> {
  await boss.createQueue(QUEUES.extract, { expireInSeconds: 90, retryLimit: EXTRACT_RETRY_LIMIT });
  await boss.createQueue(QUEUES.route);
  await boss.createQueue(QUEUES.webhook, WEBHOOK_QUEUE_OPTIONS);
  await boss.createQueue(QUEUES.email);
  await boss.createQueue(QUEUES.sweep);
  await boss.createQueue(QUEUES.contactPurge);
  // createQueue does not change an existing queue (the deployed webhook queue has retryLimit 2), and
  // pg-boss must never retry a webhook job on its own: the app schedule owns retries (D-14).
  await boss.updateQueue(QUEUES.webhook, WEBHOOK_QUEUE_OPTIONS);
}
