import type { PgBoss } from 'pg-boss';

export const QUEUES = {
  extract: 'extract',
  route: 'route',
  webhook: 'webhook',
  email: 'email',
  sweep: 'sweep',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Idempotent: safe to call on every boot. Phase 1 only gives `extract` and `sweep` real handlers. */
export async function ensureQueues(boss: PgBoss): Promise<void> {
  await boss.createQueue(QUEUES.extract, { expireInSeconds: 90, retryLimit: 1 });
  await boss.createQueue(QUEUES.route);
  await boss.createQueue(QUEUES.webhook, { expireInSeconds: 30 });
  await boss.createQueue(QUEUES.email);
  await boss.createQueue(QUEUES.sweep);
}
