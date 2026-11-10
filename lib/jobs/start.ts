import type { Job } from 'pg-boss';
import { env } from '@/lib/env';
import { checkModel } from '@/lib/extraction/bootcheck';
import { log } from '@/lib/log';
import { getBoss } from '@/lib/jobs/boss';
import { contactPurgeHandler } from '@/lib/jobs/handlers/contact-purge';
import { extractHandler } from '@/lib/jobs/handlers/extract';
import { routeHandler } from '@/lib/jobs/handlers/route';
import { sweepHandler } from '@/lib/jobs/handlers/sweep';
import { webhookHandler } from '@/lib/jobs/handlers/webhook';
import { QUEUES, type QueueName } from '@/lib/jobs/queues';

export type Handler = (jobs: Job<object>[]) => Promise<void>;

/** Queues that have a real handler; email arrives later. */
export const handlers: Partial<Record<QueueName, Handler>> = {
  [QUEUES.extract]: extractHandler,
  [QUEUES.route]: routeHandler,
  [QUEUES.sweep]: sweepHandler,
  [QUEUES.contactPurge]: contactPurgeHandler,
  [QUEUES.webhook]: webhookHandler,
};

/** One slow subscriber must not stall the other deliveries, so webhook runs 4 jobs at once. */
const WORK_OPTIONS: Partial<Record<QueueName, { localConcurrency: number }>> = {
  [QUEUES.webhook]: { localConcurrency: 4 },
};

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
      await boss.work<object>(name, { localConcurrency: 1, ...WORK_OPTIONS[name], pollingIntervalSeconds: 1 }, handler);
    }
    // Every minute, and once now: recovers records left PROCESSING while the instance slept (D-06).
    await boss.schedule(QUEUES.sweep, '* * * * *');
    // Daily retention purge of driver contacts (SPEC 24.8).
    await boss.schedule(QUEUES.contactPurge, '17 3 * * *');
    await sweepHandler().catch((err: unknown) => log.error({ err }, 'initial sweep failed'));

    process.once('SIGTERM', () => {
      void boss.stop({ graceful: true });
    });
    log.info({ queues: Object.keys(handlers), extractionMode: env.EXTRACTION_MODE }, 'workers started');

    if (env.EXTRACTION_MODE === 'live' && env.EXTRACTION_MODEL) {
      // Logged, never fatal: the web app must keep serving even with a bad model choice.
      void checkModel(env.EXTRACTION_MODEL, env.EXTRACTION_TOOL_CHOICE, {
        dataCollectionSetting: env.OPENROUTER_DATA_COLLECTION,
      })
        .then((r) => {
          log.info({ model: env.EXTRACTION_MODEL, table: r.table }, 'model check passed');
          for (const w of r.warnings) log.warn({ model: env.EXTRACTION_MODEL }, w);
        })
        .catch((err: unknown) =>
          log.error({ model: env.EXTRACTION_MODEL, message: err instanceof Error ? err.message : String(err) }, 'model check FAILED'),
        );
    }
  } catch (err) {
    globalThis.__workersStarted = false;
    throw err;
  }
}
