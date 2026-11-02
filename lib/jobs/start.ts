import type { Job } from 'pg-boss';
import { env } from '@/lib/env';
import { log } from '@/lib/log';
import { getBoss } from '@/lib/jobs/boss';
import type { QueueName } from '@/lib/jobs/queues';

export type Handler = (jobs: Job<object>[]) => Promise<void>;

/** Plan 01-07 registers the extract and sweep handlers here. */
export const handlers: Partial<Record<QueueName, Handler>> = {};

export async function startWorkers(): Promise<void> {
  if (globalThis.__workersStarted) return;
  if (!env.RUN_WORKERS) {
    log.info('workers disabled (RUN_WORKERS=false)');
    return;
  }
  globalThis.__workersStarted = true;
  try {
    const boss = await getBoss();
    for (const [name, handler] of Object.entries(handlers) as [QueueName, Handler][]) {
      await boss.work<object>(name, { localConcurrency: 1 }, handler);
    }
    process.once('SIGTERM', () => {
      void boss.stop({ graceful: true });
    });
    log.info({ queues: Object.keys(handlers) }, 'workers started');
  } catch (err) {
    globalThis.__workersStarted = false;
    throw err;
  }
}
