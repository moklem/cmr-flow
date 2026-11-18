/**
 * Demo data reset core (RESEARCH Pitfall 4, D-16), shared by `pnpm db:reset-demo` and the admin button.
 *
 * Removes every captured record and its history (CmrRecord, CmrVersion, AuditEvent, FileRef, Blob,
 * ShareLink, WebhookAttempt, WebhookDelivery, ActorProfile, DriverContact) and queued jobs, resets
 * Order.podStatus to NONE (no record means no POD, FR-X-02), then runs the idempotent seed and,
 * where the caller supplies it, seeds pre-processed demo records. Orders, capture links (printed QR
 * codes stay valid), office users, API keys, webhook subscriptions and the GeoCache and RouteCache
 * tables (they save ORS quota) are kept.
 *
 * The history tables are protected by immutability triggers, so the truncate happens inside one
 * transaction with `DISABLE TRIGGER USER`, and the triggers are switched on again in `finally`
 * (also when the truncate fails). This file takes every resource as a parameter, so the script, the
 * route and the integration tests inject their own connection, queue and seed.
 */
import type pg from 'pg';
import { ApiError } from '@/lib/api/errors';
import type { SeedResult } from '@/prisma/seed';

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

/** A lock held by a busy request must not hang the button: the truncate gives up after this long. */
export const RESET_LOCK_TIMEOUT = '10s';

export type PgQueryable = Pick<pg.Client, 'query'>;
export type PgClientLike = PgQueryable & { connect(): Promise<unknown>; end(): Promise<unknown> };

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
    await client.query(`SET LOCAL lock_timeout = '${RESET_LOCK_TIMEOUT}'`);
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

export type SeedRecordsResult = {
  /** Stems of the demo records that were created and extracted. */
  seeded: string[];
  /** Stems that were skipped because no recording (or fixture image) exists. Never invented. */
  missing: string[];
};

export type DemoResetDeps = {
  /** The raw ALLOW_DEMO_RESET value; anything but true or 1 refuses. */
  allow: string | undefined;
  /** A fresh, not yet connected client; the core connects it, uses it for the truncate and ends it. */
  makeClient: () => PgClientLike;
  /** Delete queued and stored jobs of every work queue (the schedule of the sweeper is kept). */
  purgeJobs: () => Promise<void>;
  /** The idempotent seed (orders, capture link, users, API key). */
  seed: () => Promise<SeedResult>;
  /** Optional: pre-processed demo records; runs after the seed with its result. */
  seedRecords?: (seed: SeedResult) => Promise<SeedRecordsResult>;
};

export type DemoResetResult = {
  ok: true;
  seeded: string[];
  missing: string[];
  /** Orders created or kept by the seed. */
  orders: number;
  /** The raw seed result. It can hold a generated API key plaintext: never put it in a response. */
  seed: SeedResult;
};

declare global {
  var __demoResetRunning: boolean | undefined;
}

/** The single-flight guard is process wide (one Render instance), so two clicks cannot interleave. */
export function demoResetRunning(): boolean {
  return globalThis.__demoResetRunning === true;
}

export async function runDemoReset(deps: DemoResetDeps): Promise<DemoResetResult> {
  assertResetAllowed(deps.allow);
  if (globalThis.__demoResetRunning) {
    throw new ApiError(409, 'RESET_RUNNING', 'A demo reset is already running. Wait for it to finish.');
  }
  globalThis.__demoResetRunning = true;
  try {
    const client = deps.makeClient();
    await client.connect();
    try {
      await truncateCaptured(client);
    } finally {
      await client.end();
    }

    await deps.purgeJobs();
    const seed = await deps.seed();
    const records = deps.seedRecords ? await deps.seedRecords(seed) : { seeded: [], missing: [] };
    return { ok: true, seeded: records.seeded, missing: records.missing, orders: seed.orders, seed };
  } finally {
    globalThis.__demoResetRunning = false;
  }
}
