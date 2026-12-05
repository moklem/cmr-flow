import pg from 'pg';
import { ApiError, errorResponse } from '@/lib/api/errors';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { log } from '@/lib/log';
import {
  runDemoReset,
  type DemoResetDeps,
  type DemoResetResult,
  type PgClientLike,
} from '@/lib/demo/reset';
import { seedArchiveRecords } from '@/lib/demo/seed-archive';
import { loadDemoRecordList, seedDemoRecords } from '@/lib/demo/seed-records';
import { QUEUES } from '@/lib/jobs/queues';
import { parseBackofficeUsers, runSeed } from '@/prisma/seed';

/**
 * Test seams. Production code never assigns them. A Next route file may only export HTTP handlers, so
 * the integration tests flip the flag and replace the slow seed through this object.
 */
export const demoResetHooks: {
  enabled?: () => boolean;
  run?: () => Promise<DemoResetResult>;
} = {};

export function demoResetEnabled(): boolean {
  return (demoResetHooks.enabled ?? (() => env.ALLOW_DEMO_RESET))();
}

/**
 * Checked first in the route, before auth and body validation, so a deployment without the flag does
 * not advertise the endpoint (T-03-39).
 */
export function notFoundUnlessEnabled(): Response | null {
  return demoResetEnabled() ? null : errorResponse(new ApiError(404, 'NOT_FOUND', 'Not found'));
}

/** Name recorded for the archive's office decisions: the first clerk of BACKOFFICE_USERS. */
export function archiveClerk(users = env.BACKOFFICE_USERS): string {
  const list = parseBackofficeUsers(users);
  return (list.find((u) => u.role === 'clerk') ?? list[0])?.username ?? 'clerk';
}

/** The real core wired to the app's own resources: same DATABASE_URL, the in-process pg-boss, the app's prisma client. */
export function defaultDemoResetDeps(): DemoResetDeps {
  return {
    allow: process.env.ALLOW_DEMO_RESET,
    // Same connection string the app uses; pg takes sslmode from it. One short-lived connection, not the app pool.
    makeClient: () => new pg.Client({ connectionString: env.DATABASE_URL }) as unknown as PgClientLike,
    purgeJobs: async () => {
      // The web process already owns a pg-boss (createCmr needs it too): no second instance on 512 MB.
      const { getBoss } = await import('@/lib/jobs/boss');
      const boss = await getBoss();
      for (const name of Object.values(QUEUES)) {
        if (name === QUEUES.sweep) continue;
        await boss.deleteAllJobs(name);
      }
    },
    seed: () =>
      runSeed(prisma, {
        BACKOFFICE_USERS: env.BACKOFFICE_USERS,
        SEED_API_KEY: process.env.SEED_API_KEY,
        APP_BASE_URL: env.APP_BASE_URL,
        CAPTURE_LINK_DAYS: process.env.CAPTURE_LINK_DAYS,
        PITCH_CAPTURE_TOKEN: process.env.PITCH_CAPTURE_TOKEN,
      }),
    seedRecords: async (seed) => {
      const out = { seeded: [] as string[], missing: [] as string[] };
      // Pitch archive first (older, already decided records), then the pre-processed demo records.
      if (env.DEMO_ARCHIVE_RECORDS) {
        const r = await seedArchiveRecords({ captureLinkToken: seed.captureLink.token, clerk: archiveClerk() });
        out.seeded.push(...r.seeded);
        out.missing.push(...r.missing);
      }
      if (env.DEMO_SEED_RECORDS) {
        const r = await seedDemoRecords(await loadDemoRecordList(), { captureLinkToken: seed.captureLink.token });
        out.seeded.push(...r.seeded);
        out.missing.push(...r.missing);
      }
      return out;
    },
  };
}

/**
 * What the route does after auth, CSRF and the typed word passed. Logs who pressed the button
 * (T-03-43) and returns only {ok, seeded, missing, orders}: never the database URL, never the seed
 * result (it can hold a generated API key).
 */
export async function performDemoReset(username: string): Promise<Response> {
  log.warn({ user: username }, 'demo reset');
  const result = await (demoResetHooks.run ?? (() => runDemoReset(defaultDemoResetDeps())))();
  return Response.json(
    { ok: true, seeded: result.seeded, missing: result.missing, orders: result.orders },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
