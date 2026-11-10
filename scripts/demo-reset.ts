/**
 * Demo data reset (RESEARCH Pitfall 4).
 *
 *   ALLOW_DEMO_RESET=true pnpm db:reset-demo
 *
 * Removes every captured record and its history (CmrRecord, CmrVersion, AuditEvent, FileRef,
 * Blob, ShareLink, WebhookAttempt, WebhookDelivery, ActorProfile) and queued jobs, resets
 * Order.podStatus to NONE (no record means no POD, FR-X-02), then runs the idempotent seed.
 * Orders, capture links (printed QR codes stay valid), office users, API keys, webhook
 * subscriptions and the GeoCache and RouteCache tables (they save ORS quota) are kept.
 *
 * The history tables are protected by immutability triggers, so the truncate happens inside one
 * transaction with `DISABLE TRIGGER USER`, and the triggers are switched on again in `finally`
 * (also when the truncate fails). Run it against a hosted database with the EXTERNAL connection
 * URL; non-local hosts get TLS (RESEARCH Pitfall 14).
 */
import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import { PgBoss } from 'pg-boss';
import pg from 'pg';
import { PrismaClient } from '@/generated/prisma/client';
import { QUEUES, ensureQueues } from '@/lib/jobs/queues';
import { runSeed, type SeedResult } from '@/prisma/seed';
import { clientConfig, isLocalUrl, type PgQueryable } from './tamper-demo';

/** The four tables guarded by `reject_mutation` triggers. */
export const PROTECTED_TABLES = ['AuditEvent', 'CmrVersion', 'FileRef', 'Blob'] as const;

/**
 * Truncated by the reset. Order, CaptureLink, OfficeUser, ApiKey, WebhookSubscription, GeoCache and
 * RouteCache are kept. WebhookAttempt (FK child) must be listed together with WebhookDelivery.
 */
export const RESET_TABLES = [
  'WebhookAttempt',
  'WebhookDelivery',
  'AuditEvent',
  'CmrVersion',
  'FileRef',
  'Blob',
  'ShareLink',
  'CmrRecord',
  'ActorProfile',
  'DriverContact',
] as const;

export function assertResetAllowed(flag: string | undefined): void {
  const v = flag?.trim().toLowerCase();
  if (v === 'true' || v === '1') return;
  throw new Error('Refusing to reset the demo data. Set ALLOW_DEMO_RESET=true to allow it.');
}

const quoted = (names: readonly string[]) => names.map((n) => `"${n}"`).join(', ');

/**
 * Truncate all captured data. The caller owns the connection. Triggers are re-enabled in
 * `finally` after COMMIT/ROLLBACK, whatever happened above.
 */
export async function truncateCaptured(client: PgQueryable): Promise<void> {
  try {
    await client.query('BEGIN');
    for (const t of PROTECTED_TABLES) await client.query(`ALTER TABLE "${t}" DISABLE TRIGGER USER`);
    await client.query(`TRUNCATE ${quoted(RESET_TABLES)}`);
    // no record means no proof of delivery (FR-X-02)
    await client.query(`UPDATE "Order" SET "podStatus" = 'NONE'`);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    for (const t of PROTECTED_TABLES) await client.query(`ALTER TABLE "${t}" ENABLE TRIGGER USER`);
  }
}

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

  const client = new pg.Client(clientConfig(opts.url));
  await client.connect();
  try {
    await truncateCaptured(client);
  } finally {
    await client.end();
  }

  await purgeJobs(opts.url);

  const adapter = new PrismaPg({
    connectionString: opts.url,
    max: 2,
    ...(isLocalUrl(opts.url) ? {} : { ssl: { rejectUnauthorized: false } }),
  });
  const db = new PrismaClient({ adapter });
  try {
    return await runSeed(db, {
      BACKOFFICE_USERS: opts.backofficeUsers,
      SEED_API_KEY: opts.seedApiKey,
      APP_BASE_URL: opts.appBaseUrl,
    });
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
