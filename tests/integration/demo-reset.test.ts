import 'dotenv/config';
import pg from 'pg';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { QUEUES } from '@/lib/jobs/queues';
import { createCmr } from '@/lib/cmr/service';
import { runSeed } from '@/prisma/seed';
import { seedOrders } from '@/prisma/seed-data/orders';
import { assertResetAllowed, PROTECTED_TABLES, resetDemo, truncateCaptured } from '../../scripts/demo-reset';
import { clientConfig } from '../../scripts/tamper-demo';
import { captureInput, TEST_URL } from './helpers';

process.env.DATABASE_URL = TEST_URL;

const db = createPrismaClient(TEST_URL, 10);
let client: pg.Client;

async function count(table: string): Promise<number> {
  const res = await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM "${table}"`);
  return Number(res.rows[0]!.n);
}

async function triggerStates(): Promise<{ table: string; tgenabled: string }[]> {
  const out: { table: string; tgenabled: string }[] = [];
  for (const t of PROTECTED_TABLES) {
    const res = await client.query<{ tgenabled: string }>(
      `SELECT tgenabled FROM pg_trigger WHERE tgrelid = $1::regclass AND NOT tgisinternal`,
      [`"${t}"`],
    );
    for (const row of res.rows) out.push({ table: t, tgenabled: row.tgenabled });
  }
  return out;
}

// seed.test.ts asserts a fresh seed (`created: true`) and the decide/webhook tests count deliveries per
// active subscription, so what this file adds to the shared test database is removed again.
const seedBefore = { link: false, orders: 0, key: false };

beforeAll(async () => {
  await getBoss();
  client = new pg.Client(clientConfig(TEST_URL));
  await client.connect();
  seedBefore.link = (await db.captureLink.count({ where: { label: 'Demo dock' } })) > 0;
  seedBefore.orders = await db.order.count({ where: { dsvOrderId: { startsWith: 'DSV-RD-2026-1000' } } });
  seedBefore.key = (await db.apiKey.count({ where: { name: 'demo' } })) > 0;
});

afterAll(async () => {
  const subs = await db.webhookSubscription.findMany({ where: { secret: 'reset-test-secret' }, select: { id: true } });
  const subIds = subs.map((s) => s.id);
  await db.webhookAttempt.deleteMany({ where: { delivery: { subscriptionId: { in: subIds } } } });
  await db.webhookDelivery.deleteMany({ where: { subscriptionId: { in: subIds } } });
  await db.webhookSubscription.deleteMany({ where: { id: { in: subIds } } });
  if (!seedBefore.link) await db.captureLink.deleteMany({ where: { label: 'Demo dock' } });
  if (seedBefore.orders === 0) {
    await db.order.deleteMany({ where: { dsvOrderId: { startsWith: 'DSV-RD-2026-1000' }, cmrs: { none: {} } } });
  }
  if (!seedBefore.key) await db.apiKey.deleteMany({ where: { name: 'demo' } });
  await client.end();
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('demo reset', () => {
  it('refuses to run without ALLOW_DEMO_RESET=true and touches nothing', async () => {
    const seeded = await runSeed(db, { APP_BASE_URL: 'http://localhost:3000' });
    const { record } = await createCmr(captureInput(), { db });
    const before = await count('CmrRecord');

    expect(() => assertResetAllowed(undefined)).toThrow(/ALLOW_DEMO_RESET/);
    expect(() => assertResetAllowed('false')).toThrow(/ALLOW_DEMO_RESET/);
    await expect(resetDemo({ url: TEST_URL, allowDemoReset: undefined })).rejects.toThrow(/ALLOW_DEMO_RESET/);

    expect(await count('CmrRecord')).toBe(before);
    expect(await db.cmrRecord.findUnique({ where: { id: record.id } })).not.toBeNull();
    expect(seeded.orders).toBe(11);
  });

  it('removes records, history and queued jobs, keeps orders and capture links, re-enables the triggers', async () => {
    const seeded = await runSeed(db, { APP_BASE_URL: 'http://localhost:3000' });
    await createCmr(captureInput(), { db });
    await createCmr(captureInput(), { db });
    await db.driverContact.create({ data: { deviceId: 'reset-test-device', channel: 'EMAIL', value: 'reset@example.test' } });
    expect(await count('DriverContact')).toBeGreaterThanOrEqual(1);

    // Phase 2 tables: an attempt log row and a POD status must be reset, the caches must survive
    const sub = await db.webhookSubscription.create({
      data: { url: 'https://example.test/hook', events: ['cmr.approved'], secret: 'reset-test-secret' },
    });
    const delivery = await db.webhookDelivery.create({
      data: { subscriptionId: sub.id, event: 'cmr.approved', payload: {} },
    });
    await db.webhookAttempt.create({
      data: { deliveryId: delivery.id, attemptNo: 1, at: new Date(), durationMs: 12, status: 200 },
    });
    const anOrder = await db.order.findFirstOrThrow();
    await db.order.update({ where: { id: anOrder.id }, data: { podStatus: 'APPROVED' } });
    const expires = new Date(Date.now() + 86_400_000);
    await db.geoCache.upsert({
      where: { key: 'reset-test-geo' },
      create: { key: 'reset-test-geo', found: true, lat: 1, lon: 2, expiresAt: expires },
      update: {},
    });
    await db.routeCache.upsert({
      where: { key: 'reset-test-route' },
      create: {
        key: 'reset-test-route',
        distanceKm: 1,
        durationH: 1,
        ferry: false,
        ferryKm: 0,
        geometry: [[0, 0], [1, 1]],
        provider: 'test',
        expiresAt: expires,
      },
      update: {},
    });
    expect(await count('WebhookAttempt')).toBeGreaterThanOrEqual(1);

    expect(await count('CmrRecord')).toBeGreaterThanOrEqual(2);
    expect(await count('AuditEvent')).toBeGreaterThanOrEqual(2);
    expect(await count('Blob')).toBeGreaterThanOrEqual(2);

    // createCmr queued extract jobs in the same transaction; they must be gone afterwards.
    const probe = new PgBoss({ connectionString: TEST_URL, max: 2, supervise: false, schedule: false });
    probe.on('error', () => undefined);
    await probe.start();
    try {
      const queued = await probe.findJobs(QUEUES.extract);
      expect(queued.length).toBeGreaterThan(0);

      const result = await resetDemo({ url: TEST_URL, allowDemoReset: 'true', appBaseUrl: 'http://localhost:3000' });

      for (const table of ['CmrRecord', 'CmrVersion', 'AuditEvent', 'FileRef', 'Blob', 'ShareLink', 'ActorProfile', 'WebhookAttempt', 'WebhookDelivery', 'DriverContact']) {
        expect(await count(table), table).toBe(0);
      }
      expect(await db.order.count({ where: { podStatus: { not: 'NONE' } } })).toBe(0);
      expect(await db.geoCache.count({ where: { key: 'reset-test-geo' } })).toBe(1);
      expect(await db.routeCache.count({ where: { key: 'reset-test-route' } })).toBe(1);
      // the 10 seed orders are kept; other test files sharing this database may hold orders of their
      // own at the same moment, so only the seed orders are counted
      const seedIds = seedOrders(new Date()).map((o) => o.dsvOrderId);
      expect(await db.order.count({ where: { dsvOrderId: { in: seedIds } } })).toBe(10);
      expect(await count('CaptureLink')).toBeGreaterThanOrEqual(1);
      expect(await count('ApiKey')).toBeGreaterThanOrEqual(1);
      // printed QR codes stay valid: the Demo dock token did not change
      expect(result.captureLink.token).toBe(seeded.captureLink.token);
      expect(result.captureLink.created).toBe(false);

      expect(await probe.findJobs(QUEUES.extract)).toHaveLength(0);
    } finally {
      await probe.stop({ graceful: false });
    }

    for (const t of await triggerStates()) expect(t.tgenabled, t.table).toBe('O');
    await expect(client.query(`TRUNCATE "AuditEvent" CASCADE`)).rejects.toThrow(/immutable table/);

    // the database is usable again: a new capture works, its chain starts at seq 1 and is guarded
    const { record } = await createCmr(captureInput(), { db });
    await expect(client.query(`UPDATE "AuditEvent" SET type = 'x' WHERE "cmrId" = $1`, [record.id])).rejects.toThrow(
      /immutable table/,
    );
    const first = await client.query<{ seq: number }>(`SELECT min(seq) AS seq FROM "AuditEvent" WHERE "cmrId" = $1`, [record.id]);
    expect(first.rows[0]!.seq).toBe(1);
  });

  it('re-enables the triggers when the truncate fails halfway', async () => {
    // a client whose TRUNCATE statement fails after the triggers were disabled
    const failing = {
      query: async (sql: string, params?: unknown[]) => {
        if (sql.startsWith('TRUNCATE')) throw new Error('simulated truncate failure');
        return client.query(sql, params);
      },
    };
    await expect(truncateCaptured(failing as unknown as pg.Client)).rejects.toThrow(/simulated/);
    for (const t of await triggerStates()) expect(t.tgenabled, t.table).toBe('O');
    const { record } = await createCmr(captureInput(), { db });
    await expect(client.query(`UPDATE "AuditEvent" SET type = 'x' WHERE "cmrId" = $1`, [record.id])).rejects.toThrow(
      /immutable table/,
    );
  });
});
