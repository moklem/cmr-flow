/**
 * Demo data reset (RESEARCH Pitfall 4), command line.
 *
 *   ALLOW_DEMO_RESET=true pnpm db:reset-demo
 *
 * A thin CLI over the shared core in lib/demo/reset.ts (the admin button in the office uses the same
 * core). It removes every captured record and its history and queued jobs, resets Order.podStatus to
 * NONE, then runs the idempotent seed. The pre-processed demo records are seeded by the button only:
 * this script has no web process, so it leaves the inbox empty. Orders, capture links, office users,
 * API keys, webhook subscriptions and the GeoCache and RouteCache tables are kept.
 *
 * Run it against a hosted database with the EXTERNAL connection URL; non-local hosts get TLS
 * (RESEARCH Pitfall 14).
 */
import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { PgBoss } from 'pg-boss';
import pg from 'pg';
import { createPrismaClient } from '@/lib/db';
import {
  PROTECTED_TABLES,
  RESET_TABLES,
  assertResetAllowed,
  runDemoReset,
  truncateCaptured,
  type PgClientLike,
} from '@/lib/demo/reset';
import { QUEUES, ensureQueues } from '@/lib/jobs/queues';
import { runSeed, type SeedResult } from '@/prisma/seed';
import { clientConfig, isLocalUrl } from './tamper-demo';

// Kept for the existing imports (tests, other scripts).
export { PROTECTED_TABLES, RESET_TABLES, assertResetAllowed, truncateCaptured };

/** Delete queued and stored jobs of every work queue (the schedule of the sweeper is kept). */
export async function purgeJobs(url: string): Promise<void> {
  const boss = new PgBoss({
    connectionString: url,
    max: 2,
    supervise: false,
    schedule: false,
    ...(isLocalUrl(url) ? {} : { ssl: { rejectUnauthorized: false } }),
  });
  boss.on('error', (err) => console.error('pg-boss error', err));
  await boss.start();
  try {
    await ensureQueues(boss);
    for (const name of Object.values(QUEUES)) {
      if (name === QUEUES.sweep) continue;
      await boss.deleteAllJobs(name);
    }
  } finally {
    await boss.stop({ graceful: false });
  }
}

export type ResetOptions = {
  url: string;
  allowDemoReset: string | undefined;
  appBaseUrl?: string;
  backofficeUsers?: string;
  seedApiKey?: string;
};

export async function resetDemo(opts: ResetOptions): Promise<SeedResult> {
  assertResetAllowed(opts.allowDemoReset);

  const db = createPrismaClient(opts.url, 2);
  try {
    const result = await runDemoReset({
      allow: opts.allowDemoReset,
      makeClient: () => new pg.Client(clientConfig(opts.url)) as unknown as PgClientLike,
      purgeJobs: () => purgeJobs(opts.url),
      seed: () =>
        runSeed(db, {
          BACKOFFICE_USERS: opts.backofficeUsers,
          SEED_API_KEY: opts.seedApiKey,
          APP_BASE_URL: opts.appBaseUrl,
        }),
    });
    return result.seed;
  } finally {
    await db.$disconnect();
  }
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const result = await resetDemo({
    url,
    allowDemoReset: process.env.ALLOW_DEMO_RESET,
    appBaseUrl: process.env.APP_BASE_URL,
    backofficeUsers: process.env.BACKOFFICE_USERS,
    seedApiKey: process.env.SEED_API_KEY,
  });
  console.log('Demo data reset. Triggers are enabled again; orders, capture links, users and API keys were kept.');
  console.log(`Seeded ${result.orders} orders.`);
  if (result.apiKey.generatedPlaintext) {
    console.log(`API key "demo" (shown once, only its hash is stored): ${result.apiKey.generatedPlaintext}`);
  }
  console.log(`Demo capture link: ${result.captureLink.url}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
