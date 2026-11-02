import { PgBoss } from 'pg-boss';
import { env } from '@/lib/env';
import { log } from '@/lib/log';
import { ensureQueues } from '@/lib/jobs/queues';

declare global {
  var __bossPromise: Promise<PgBoss> | undefined;
  var __workersStarted: boolean | undefined;
}

async function createBoss(): Promise<PgBoss> {
  const boss = new PgBoss({ connectionString: env.DATABASE_URL, max: 5, schedule: true });
  // Mandatory: an unhandled 'error' event would crash the process.
  boss.on('error', (err) => log.error({ err }, 'pg-boss error'));
  await boss.start();
  await ensureQueues(boss);
  return boss;
}

/**
 * Process-wide pg-boss singleton. The instrumentation bundle and route handlers are separate
 * module graphs, so the instance lives on globalThis and both call getBoss().
 */
export function getBoss(): Promise<PgBoss> {
  if (!globalThis.__bossPromise) {
    const p = createBoss();
    p.catch(() => {
      // allow a retry on the next call if startup failed
      if (globalThis.__bossPromise === p) globalThis.__bossPromise = undefined;
    });
    globalThis.__bossPromise = p;
  }
  return globalThis.__bossPromise;
}
