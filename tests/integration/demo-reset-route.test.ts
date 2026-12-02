import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '@/lib/auth/scrypt';
import { SESSION_COOKIE, signSession } from '@/lib/auth/session';
import { createCmr } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import {
  PROTECTED_TABLES,
  demoResetRunning,
  runDemoReset,
  truncateCaptured,
  type DemoResetResult,
} from '@/lib/demo/reset';
import { defaultDemoResetDeps, demoResetHooks } from '@/lib/demo/route';
import { loadDemoRecordList, seedDemoRecords } from '@/lib/demo/seed-records';
import { getBoss } from '@/lib/jobs/boss';
import { QUEUES } from '@/lib/jobs/queues';
import { runSeed } from '@/prisma/seed';
import { POST } from '@/app/api/internal/office/demo-reset/route';
import { clientConfig } from '../../scripts/tamper-demo';
import { captureInput, TEST_URL } from './helpers';

// FR-X / D-16 / D-17: the admin demo reset. The recordings come from the small committed test set
// (tests/fixtures/recordings/test-set, plan 03-07), so the winner of the model comparison can change
// without breaking this file.

process.env.DATABASE_URL = TEST_URL;
process.env.APP_BASE_URL = 'http://localhost:3000';
process.env.ALLOW_DEMO_RESET = 'true';
// The seed in the route reads these; the test database must not receive office users from a developer .env.
process.env.BACKOFFICE_USERS = '';
process.env.SEED_API_KEY = '';
const ORIGIN = 'http://localhost:3000';
const ENDPOINT = `${ORIGIN}/api/internal/office/demo-reset`;
const ROOT = path.join(process.cwd(), 'tests', 'fixtures', 'recordings');

const db = createPrismaClient(TEST_URL, 8);
const suffix = randomBytes(4).toString('hex');
const CLERK = `clerk_dr_${suffix}`;
const ADMIN = `admin_dr_${suffix}`;
let clerkCookie = '';
let adminCookie = '';
let client: pg.Client;

const seedBefore = { link: false, orders: 0, key: false };

type PostOpts = { cookie?: string; origin?: string | null };
function req(body: unknown, opts: PostOpts = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const origin = opts.origin === undefined ? ORIGIN : opts.origin;
  if (origin) headers.origin = origin;
  if (opts.cookie) headers.cookie = opts.cookie;
  return new Request(ENDPOINT, { method: 'POST', headers, body: JSON.stringify(body) });
}
const press = (body: unknown = { confirm: 'RESET' }, o: PostOpts = { cookie: adminCookie }) => POST(req(body, o));

async function code(res: Response): Promise<string> {
  return ((await res.json()) as { error: { code: string } }).error.code;
}

async function count(table: string): Promise<number> {
  const res = await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM "${table}"`);
  return Number(res.rows[0]!.n);
}

async function triggersEnabled(): Promise<void> {
  for (const t of PROTECTED_TABLES) {
    const res = await client.query<{ tgenabled: string }>(
      `SELECT tgenabled FROM pg_trigger WHERE tgrelid = $1::regclass AND NOT tgisinternal`,
      [`"${t}"`],
    );
    expect(res.rows.length, t).toBeGreaterThan(0);
    for (const row of res.rows) expect(row.tgenabled, t).toBe('O');
  }
}

/** The real core and wiring, with the recordings of the committed test set instead of the demo set. */
function runWithTestSet(set = 'test-set'): () => Promise<DemoResetResult> {
  return () =>
    runDemoReset({
      ...defaultDemoResetDeps(),
      seedRecords: async (seed) =>
        seedDemoRecords(await loadDemoRecordList(), { captureLinkToken: seed.captureLink.token, set, recordingsRoot: ROOT }),
    });
}

beforeAll(async () => {
  await getBoss();
  client = new pg.Client(clientConfig(TEST_URL));
  await client.connect();
  seedBefore.link = (await db.captureLink.count({ where: { label: 'Demo dock' } })) > 0;
  seedBefore.orders = await db.order.count({ where: { dsvOrderId: { startsWith: 'DSV-RD-2026-1000' } } });
  seedBefore.key = (await db.apiKey.count({ where: { name: 'demo' } })) > 0;
  const clerk = await db.officeUser.create({
    data: { username: CLERK, passwordHash: await hashPassword('pw-clerk-test'), role: 'clerk' },
  });
  const admin = await db.officeUser.create({
    data: { username: ADMIN, passwordHash: await hashPassword('pw-admin-test'), role: 'admin' },
  });
  clerkCookie = `${SESSION_COOKIE}=${await signSession({ sub: clerk.id, username: clerk.username, role: 'clerk' })}`;
  adminCookie = `${SESSION_COOKIE}=${await signSession({ sub: admin.id, username: admin.username, role: 'admin' })}`;
});

afterEach(() => {
  delete demoResetHooks.enabled;
  delete demoResetHooks.run;
});

afterAll(async () => {
  // other files share this database: remove the records, jobs and seed rows this file added
  await truncateCaptured(client);
  const boss = await getBoss();
  for (const name of [QUEUES.extract, QUEUES.route, QUEUES.webhook]) await boss.deleteAllJobs(name);
  const subs = await db.webhookSubscription.findMany({ where: { secret: `dr-test-${suffix}` }, select: { id: true } });
  const subIds = subs.map((s) => s.id);
  await db.webhookAttempt.deleteMany({ where: { delivery: { subscriptionId: { in: subIds } } } });
  await db.webhookDelivery.deleteMany({ where: { subscriptionId: { in: subIds } } });
  await db.webhookSubscription.deleteMany({ where: { id: { in: subIds } } });
  await db.geoCache.deleteMany({ where: { key: `dr-geo-${suffix}` } });
  await db.routeCache.deleteMany({ where: { key: `dr-route-${suffix}` } });
  await db.officeUser.deleteMany({ where: { username: { in: [CLERK, ADMIN] } } });
  if (!seedBefore.link) await db.captureLink.deleteMany({ where: { label: 'Demo dock' } });
  if (seedBefore.orders === 0) {
    await db.order.deleteMany({ where: { dsvOrderId: { startsWith: 'DSV-RD-2026-1000' }, cmrs: { none: {} } } });
  }
  if (!seedBefore.key) await db.apiKey.deleteMany({ where: { name: 'demo' } });
  await client.end();
  await boss.stop({ graceful: false });
  await db.$disconnect();
});

describe('POST /api/internal/office/demo-reset: access', () => {
  it('answers 404 when ALLOW_DEMO_RESET is off, before auth and body validation', async () => {
    demoResetHooks.enabled = () => false;
    expect((await press()).status).toBe(404);
    expect((await press({}, {})).status).toBe(404);
    expect((await press({ confirm: 'nope' }, { cookie: clerkCookie })).status).toBe(404);
  });

  it('401 without a session, 403 for a clerk, 403 for a foreign Origin, 400 without the typed word', async () => {
    const before = await count('CmrRecord');
    expect((await press({ confirm: 'RESET' }, {})).status).toBe(401);
    const clerk = await press({ confirm: 'RESET' }, { cookie: clerkCookie });
    expect(clerk.status).toBe(403);
    expect(await code(clerk)).toBe('FORBIDDEN');
    expect((await press({ confirm: 'RESET' }, { cookie: adminCookie, origin: 'https://evil.example' })).status).toBe(403);
    expect((await press({ confirm: 'RESET' }, { cookie: adminCookie, origin: null })).status).toBe(403);
    for (const bad of [{}, { confirm: 'reset' }, { confirm: 'RESET ' }, { confirm: true }, { confirm: '' }]) {
      const res = await press(bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(await code(res)).toBe('VALIDATION_ERROR');
    }
    expect(await count('CmrRecord')).toBe(before);
  });
});

describe('POST /api/internal/office/demo-reset: the reset', () => {
  it('wipes captured data, keeps the rest, seeds records from recordings and re-enables the triggers', async () => {
    demoResetHooks.run = runWithTestSet();
    await runSeed(db, { APP_BASE_URL: ORIGIN });
    await createCmr(captureInput(), { db });
    await createCmr(captureInput(), { db });
    const sub = await db.webhookSubscription.create({
      data: { url: 'https://example.test/hook', events: ['cmr.issued'], secret: `dr-test-${suffix}` },
    });
    const delivery = await db.webhookDelivery.create({ data: { subscriptionId: sub.id, event: 'cmr.issued', payload: {} } });
    await db.webhookAttempt.create({ data: { deliveryId: delivery.id, attemptNo: 1, at: new Date(), durationMs: 5, status: 200 } });
    await db.driverContact.create({ data: { deviceId: 'dr-device', channel: 'EMAIL', value: 'dr@example.test' } });
    const anOrder = await db.order.findFirstOrThrow();
    await db.order.update({ where: { id: anOrder.id }, data: { podStatus: 'APPROVED' } });
    const expires = new Date(Date.now() + 86_400_000);
    await db.geoCache.create({ data: { key: `dr-geo-${suffix}`, found: true, lat: 1, lon: 2, expiresAt: expires } });
    await db.routeCache.create({
      data: { key: `dr-route-${suffix}`, distanceKm: 1, durationH: 1, ferry: false, ferryKm: 0, geometry: [[0, 0]], provider: 'test', expiresAt: expires },
    });
    const keysBefore = await db.apiKey.count();
    const usersBefore = await db.officeUser.count();
    const linksBefore = await db.captureLink.count();
    const list = await loadDemoRecordList();

    const res = await press();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const text = await res.text();
    expect(text).not.toContain('postgresql://');
    const body = JSON.parse(text) as { ok: boolean; seeded: string[]; missing: string[]; orders: number };
    expect(Object.keys(body).sort()).toEqual(['missing', 'ok', 'orders', 'seeded']);
    expect(body.ok).toBe(true);
    expect(body.orders).toBe(11);
    // the test set holds one recording: one record is seeded, the rest is reported, never invented
    expect(body.seeded).toEqual(['pod-clean-100002']);
    expect(body.seeded.length + body.missing.length).toBe(list.length);
    expect(body.missing.sort()).toEqual(list.map((e) => e.stem).filter((s) => s !== 'pod-clean-100002').sort());

    // captured data is gone, except the records the reset seeded itself
    for (const table of ['WebhookAttempt', 'WebhookDelivery', 'DriverContact']) expect(await count(table), table).toBe(0);
    const records = await db.cmrRecord.findMany({ include: { files: true } });
    expect(records).toHaveLength(1);
    const rec = records[0]!;
    // the seeded record goes through the normal decision step (SPEC 24.15): a clean match is approved by the system
    expect(rec.reviewStatus).toBe('APPROVED');
    expect(rec.decidedBy).toBe('system');
    expect(rec.decidedAt).not.toBeNull();
    expect(rec.orderRef).toBe('DSV-RD-2026-100002');
    expect((rec.extraction as { replay?: boolean }).replay).toBe(true);
    expect(rec.files.length).toBeGreaterThan(0);
    const profile = await db.actorProfile.findFirstOrThrow({ where: { label: 'Demo driver' } });
    expect(profile.kind).toBe('field_user');
    // one system approval event, never a clerk decision or a rejection
    expect(await db.auditEvent.count({ where: { cmrId: rec.id, type: 'approved' } })).toBe(1);
    expect(await db.auditEvent.count({ where: { cmrId: rec.id, type: 'rejected' } })).toBe(0);

    // everything else survived
    expect(await db.apiKey.count()).toBeGreaterThanOrEqual(keysBefore);
    expect(await db.officeUser.count()).toBe(usersBefore);
    expect(await db.captureLink.count()).toBe(linksBefore);
    expect(await db.webhookSubscription.count({ where: { id: sub.id } })).toBe(1);
    expect(await db.geoCache.count({ where: { key: `dr-geo-${suffix}` } })).toBe(1);
    expect(await db.routeCache.count({ where: { key: `dr-route-${suffix}` } })).toBe(1);
    // orders without a record have no proof of delivery
    expect(await db.order.count({ where: { podStatus: { not: 'NONE' }, cmrs: { none: {} } } })).toBe(0);

    await triggersEnabled();
    expect(demoResetRunning()).toBe(false);
  });

  it('reports every entry as missing when the recording set does not exist, and creates no record', async () => {
    demoResetHooks.run = runWithTestSet('no-such-set-here');
    const res = await press();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { seeded: string[]; missing: string[] };
    const list = await loadDemoRecordList();
    expect(body.seeded).toEqual([]);
    expect(body.missing.sort()).toEqual(list.map((e) => e.stem).sort());
    expect(await count('CmrRecord')).toBe(0);
    expect(await count('AuditEvent')).toBe(0);
  });

  it('keeps going and reports a stem whose fixture image is missing', async () => {
    const { captureLink } = await runSeed(db, { APP_BASE_URL: ORIGIN });
    const out = await seedDemoRecords([{ stem: 'pod-clean-100002', label: 'x' }, { stem: 'pod-not-here-1', label: 'y' }], {
      captureLinkToken: captureLink.token,
      set: 'test-set',
      recordingsRoot: ROOT,
    });
    expect(out.seeded).toEqual(['pod-clean-100002']);
    expect(out.missing).toEqual(['pod-not-here-1']);
  });

  it('re-enables the triggers and frees the single-flight guard when the seeding step throws', async () => {
    demoResetHooks.run = () =>
      runDemoReset({
        ...defaultDemoResetDeps(),
        seed: () => Promise.reject(new Error('simulated seeding failure')),
      });
    const res = await press();
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ error: { code: 'INTERNAL' } });
    expect(text).not.toContain('simulated');
    await triggersEnabled();
    expect(demoResetRunning()).toBe(false);
    // the guard really bites again: a new capture's history cannot be edited
    const { record } = await createCmr(captureInput(), { db });
    await expect(client.query(`UPDATE "AuditEvent" SET type = 'x' WHERE "cmrId" = $1`, [record.id])).rejects.toThrow(
      /immutable table/,
    );
  });

  it('answers 409 to a second press while one reset is running', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const running = new Promise<void>((r) => (started = r));
    demoResetHooks.run = () =>
      runDemoReset({
        ...defaultDemoResetDeps(),
        seed: async () => {
          started();
          await gate;
          return defaultDemoResetDeps().seed();
        },
        seedRecords: undefined,
      });

    const first = press();
    await running;
    expect(demoResetRunning()).toBe(true);
    const second = await press();
    expect(second.status).toBe(409);
    expect(await code(second)).toBe('RESET_RUNNING');
    release();
    const done = await first;
    expect(done.status).toBe(200);
    expect(demoResetRunning()).toBe(false);
    await triggersEnabled();
  });
});
