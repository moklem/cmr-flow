import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import type { Job } from 'pg-boss';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as EDIT } from '@/app/api/internal/office/cmrs/[id]/edit/route';
import { POST as LINK } from '@/app/api/internal/office/cmrs/[id]/order/route';
import { hashPassword } from '@/lib/auth/scrypt';
import { SESSION_COOKIE, signSession } from '@/lib/auth/session';
import { createCmr } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import { MockExtractionClient } from '@/lib/extraction/mock';
import { runExtraction } from '@/lib/extraction/pipeline';
import { getBoss } from '@/lib/jobs/boss';
import { extractHandler } from '@/lib/jobs/handlers/extract';
import { routeHandler } from '@/lib/jobs/handlers/route';
import { loadBorderIndex } from '@/lib/route/borders';
import { memoryRouteStore } from '@/lib/route/cache';
import { defaultCheckDeps, type CheckDeps } from '@/lib/route/check';
import type { ProviderRoute } from '@/lib/route/provider-types';
import type { RouteProvider } from '@/lib/route/providers';
import { scheduleRouteCheck } from '@/lib/route/record';
import { buildRulesData } from '@/lib/route/rules-data';
import { routeCheckResultSchema } from '@/lib/route/schema';
import { seedOrders } from '@/prisma/seed-data/orders';
import { captureInput, page, testAttestation, TEST_URL } from './helpers';

// FR-R-04, D-05, D-23: the route check is delivered by a short job on the `route` queue, enqueued by
// the extract handler, the order link route and the edit route. Nothing here touches the network or
// sleeps: the queue is a spy and the providers are fakes.

vi.mock('@/lib/route/record', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/route/record')>();
  return { ...actual, scheduleRouteCheck: vi.fn(async () => undefined) };
});
vi.mock('@/lib/route/check', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/route/check')>();
  return { ...actual, defaultCheckDeps: vi.fn() };
});

process.env.DATABASE_URL = TEST_URL;
process.env.APP_BASE_URL = 'http://localhost:3000';
process.env.MOCK_LATENCY_MS = '0';
process.env.EXTRACTION_MODE = 'mock';
process.env.CONFIRM_THRESHOLD = '0.85';
// These tests exercise the clerk flow: automatic approval is switched off here (SPEC 24.15 is in auto-approve.test.ts).
process.env.AUTO_APPROVE_MIN_MATCH = '2';
const ORIGIN = 'http://localhost:3000';

const db = createPrismaClient(TEST_URL, 10);
const client = new MockExtractionClient();
const suffix = randomBytes(4).toString('hex');
const CLERK = `routejob_${suffix}`;
let cookie = '';

const spy = vi.mocked(scheduleRouteCheck);
const defaultDeps = vi.mocked(defaultCheckDeps);

const RAW = {
  parties: [
    { iso2: 'DE', inForceDate: '2022-04-05' },
    { iso2: 'FR', inForceDate: '2020-01-01' },
    { iso2: 'AT', inForceDate: '2022-01-01' },
  ],
  euMembers: ['DE', 'FR', 'NL', 'BE', 'AT'],
  knownCountries: new Set(['DE', 'FR', 'NL', 'BE', 'AT']),
  checkedOn: { parties: '2026-10-30', euMembers: '2026-11-02', rules: '2026-11-02' },
  meta: { version: 'test.1', staleAfterDays: 90, eftiFrom: '2027-07-09', sources: [] },
};
const DUISBURG_LILLE: ProviderRoute = {
  distanceKm: 330,
  durationH: 4.6,
  ferry: false,
  ferryKm: 0,
  geometry: [
    [6.76, 51.43],
    [4.4, 51.2],
    [4.35, 50.85],
    [3.06, 50.63],
  ],
  from: { lat: 51.43, lon: 6.76 },
  to: { lat: 50.63, lon: 3.06 },
  provider: 'fixture',
  geocodeQuality: 'street',
};
const fakeProvider: RouteProvider = {
  name: 'fixture',
  // Only the Duisburg to Lille pair is known; every other pair has no route (countries_only).
  route: async ({ to }) => (to.countryIso2 === 'FR' ? DUISBURG_LILLE : null),
};
const checkDeps = (): CheckDeps => ({
  providers: [fakeProvider],
  store: memoryRouteStore(),
  borders: loadBorderIndex(),
  rules: buildRulesData(RAW, { today: '2026-11-10', euTransitOk: true, now: new Date() }),
});

const place = (city: string, countryIso2: string) => ({ address: 'Teststrasse 1', postcode: '10000', city, countryIso2 });
const LONG_AGO = new Date('2020-01-01T08:00:00.000Z');

async function newOrder(dsvOrderId: string, from: ReturnType<typeof place>, to: ReturnType<typeof place>) {
  const { dsvOrderId: _ignored, ...rest } = seedOrders(new Date())[0]!;
  void _ignored;
  return db.order.create({
    data: { dsvOrderId, ...rest, takingOverPlace: from, deliveryPlace: to, plannedPickupDate: LONG_AGO },
    select: { id: true, dsvOrderId: true },
  });
}

let seedNo = 7000;
async function extracted(scenario: string) {
  // Earlier records of other suites must not count as duplicates of this one.
  await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "reviewStatus" = 'REJECTED'`);
  const { record } = await createCmr(
    captureInput({ pages: [page(seedNo++)], meta: { qualityOverrides: [], attestation: testAttestation(), mockScenario: scenario } }),
    { db },
  );
  expect((await runExtraction(record.id, { client })).outcome).toBe('done');
  return record;
}

const load = (id: string) => db.cmrRecord.findUniqueOrThrow({ where: { id } });
const job = (id: string, data: object): Job<object> =>
  ({ id: `job-${id}`, name: 'x', data, retryCount: 0, signal: new AbortController().signal }) as unknown as Job<object>;

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
function post(path: string, body: unknown) {
  return new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
    body: JSON.stringify(body),
  });
}
const edit = (id: string, body: unknown) => EDIT(post(`/api/internal/office/cmrs/${id}/edit`, body), ctx(id));
const link = (id: string, body: unknown) => LINK(post(`/api/internal/office/cmrs/${id}/order`, body), ctx(id));

beforeAll(async () => {
  await getBoss();
  for (const { dsvOrderId, ...rest } of seedOrders(new Date())) {
    await db.order.upsert({ where: { dsvOrderId }, create: { dsvOrderId, ...rest }, update: rest });
  }
  const user = await db.officeUser.create({
    data: { username: CLERK, passwordHash: await hashPassword('correct horse battery staple'), role: 'clerk' },
  });
  cookie = `${SESSION_COOKIE}=${await signSession({ sub: user.id, username: user.username, role: 'clerk' })}`;
});

afterAll(async () => {
  await db.officeUser.deleteMany({ where: { username: CLERK } });
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

beforeEach(() => {
  spy.mockReset();
  spy.mockResolvedValue(undefined);
  defaultDeps.mockReset();
  defaultDeps.mockImplementation(checkDeps);
});

const actual = () => vi.importActual<typeof import('@/lib/route/record')>('@/lib/route/record');

describe('extract handler enqueues the route check (D-05, D-23)', () => {
  it('enqueues exactly once for a record that matched an order, and nothing for an unmatched one', async () => {
    await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "reviewStatus" = 'REJECTED'`);
    const { record: matched } = await createCmr(
      captureInput({ pages: [page(seedNo++)], meta: { qualityOverrides: [], attestation: testAttestation(), mockScenario: 'pod-clean-100002' } }),
      { db },
    );
    await extractHandler([job(matched.id, { cmrId: matched.id })]);
    const row = await load(matched.id);
    expect(row.pipelineState).toBe('DONE');
    expect(row.orderId).not.toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(matched.id, 'extracted', row.orderId);

    spy.mockClear();
    const { record: loose } = await createCmr(
      captureInput({ pages: [page(seedNo++)], meta: { qualityOverrides: [], attestation: testAttestation(), mockScenario: 'pod-noref-unmatched' } }),
      { db },
    );
    await extractHandler([job(loose.id, { cmrId: loose.id })]);
    const looseRow = await load(loose.id);
    expect(looseRow.pipelineState).toBe('DONE');
    expect(looseRow.orderId).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('a throwing enqueue neither fails the job nor the extraction', async () => {
    spy.mockRejectedValue(new Error('queue down'));
    await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "reviewStatus" = 'REJECTED'`);
    const { record } = await createCmr(
      captureInput({ pages: [page(seedNo++)], meta: { qualityOverrides: [], attestation: testAttestation(), mockScenario: 'pod-clean-100002' } }),
      { db },
    );
    await expect(extractHandler([job(record.id, { cmrId: record.id })])).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(1);
    const row = await load(record.id);
    expect(row.pipelineState).toBe('DONE');
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
  });
});

describe('route worker', () => {
  it('stores a routeCheck for a linked record', async () => {
    const order = await newOrder(`RJ-${suffix}-w`, place('Duisburg', 'DE'), place('Lille', 'FR'));
    const rec = await extracted('pod-noref-unmatched');
    expect((await link(rec.id, { orderId: order.id })).status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);

    await routeHandler([job('a', { cmrId: rec.id, trigger: 'linked' })]);
    const row = await load(rec.id);
    const stored = routeCheckResultSchema.parse(row.routeCheck);
    expect(stored.countries).toMatchObject({ start: 'DE', end: 'FR' });
    expect(stored.input?.source).toBe('order');
    expect(row.routeVerdict).toBe(stored.verdict);
  });

  it('swallows a thrown check and drops a bad payload', async () => {
    const rec = await extracted('pod-noref-unmatched');
    defaultDeps.mockImplementation(() => {
      throw new Error('provider exploded');
    });
    await expect(routeHandler([job('b', { cmrId: rec.id, trigger: 'rerun' })])).resolves.toBeUndefined();
    await expect(routeHandler([job('c', { cmrId: rec.id, trigger: 'extracted' })])).resolves.toBeUndefined();
    await expect(routeHandler([job('d', { cmrId: '', trigger: 'linked' }), job('e', { nonsense: true })])).resolves.toBeUndefined();
    expect((await load(rec.id)).routeCheck).toBeNull();
  });

  it('swallows a record that does not exist', async () => {
    await expect(routeHandler([job('f', { cmrId: 'no-such-record', trigger: 'linked' })])).resolves.toBeUndefined();
  });
});

describe('edit route: only an order change enqueues (D-05)', () => {
  it('an exact printed reference auto-matches and enqueues linked once; an unrelated edit enqueues nothing', async () => {
    const dsvOrderId = `DSV-RJ-2026-${Math.floor(100000 + Math.random() * 899999)}`;
    const order = await newOrder(dsvOrderId, place('Duisburg', 'DE'), place('Lille', 'FR'));
    const rec = await extracted('pod-noref-unmatched');
    expect((await load(rec.id)).orderId).toBeNull();

    const res = await edit(rec.id, { edits: [{ path: 'otherIndications.dsvOrderRef', value: dsvOrderId }] });
    expect(res.status).toBe(200);
    expect((await load(rec.id)).orderId).toBe(order.id);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(rec.id, 'linked', order.id);

    spy.mockClear();
    const other = await edit(rec.id, { edits: [{ path: 'consignee.name', value: 'Route Job Test GmbH' }] });
    expect(other.status).toBe(200);
    expect((await load(rec.id)).orderId).toBe(order.id);
    expect(spy).not.toHaveBeenCalled();
  });

  it('a lost match (the reference is changed away) enqueues linked with no order', async () => {
    const dsvOrderId = `DSV-RJ-2026-${Math.floor(100000 + Math.random() * 899999)}`;
    const order = await newOrder(dsvOrderId, place('Duisburg', 'DE'), place('Lille', 'FR'));
    const rec = await extracted('pod-noref-unmatched');
    await edit(rec.id, { edits: [{ path: 'otherIndications.dsvOrderRef', value: dsvOrderId }] });
    expect((await load(rec.id)).orderId).toBe(order.id);
    spy.mockClear();

    await edit(rec.id, { edits: [{ path: 'otherIndications.dsvOrderRef', value: 'XYZ-NOT-AN-ORDER-1' }] });
    expect((await load(rec.id)).orderId).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(rec.id, 'linked', null);
  });
});

describe('order link route', () => {
  it('enqueues once when the link changes and not on a repeat link', async () => {
    const order = await newOrder(`RJ-${suffix}-l`, place('Duisburg', 'DE'), place('Lille', 'FR'));
    const rec = await extracted('pod-noref-unmatched');
    expect((await link(rec.id, { orderId: order.id })).status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(rec.id, 'linked', order.id);

    expect((await link(rec.id, { orderId: order.id })).status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('scheduleRouteCheck itself', () => {
  it('sends the singleton key cmrId:trigger:orderId with a 5 s window', async () => {
    const send = vi.fn(async () => 'job-id');
    await (await actual()).scheduleRouteCheck('cmr-1', 'linked', 'order-9', { send });
    expect(send).toHaveBeenCalledWith(
      'route',
      { cmrId: 'cmr-1', trigger: 'linked' },
      { singletonKey: 'cmr-1:linked:order-9', singletonSeconds: 5, retryLimit: 1 },
    );
    await (await actual()).scheduleRouteCheck('cmr-1', 'extracted', null, { send });
    expect(send).toHaveBeenLastCalledWith('route', { cmrId: 'cmr-1', trigger: 'extracted' }, expect.objectContaining({ singletonKey: 'cmr-1:extracted:none' }));
  });

  it('falls back to a detached in-process run when the send fails, and does not throw', async () => {
    const order = await newOrder(`RJ-${suffix}-f`, place('Duisburg', 'DE'), place('Lille', 'FR'));
    const rec = await extracted('pod-noref-unmatched');
    await link(rec.id, { orderId: order.id });

    const send = vi.fn(async () => {
      throw new Error('boss unavailable');
    });
    await expect(
      (await actual()).scheduleRouteCheck(rec.id, 'linked', order.id, { send, check: checkDeps(), db }),
    ).resolves.toBeUndefined();
    await vi.waitFor(async () => expect((await load(rec.id)).routeCheck).not.toBeNull());
    expect(routeCheckResultSchema.parse((await load(rec.id)).routeCheck).countries.end).toBe('FR');
  });

  it('A to B to A within the window: one job per order, and the stored check is the one for the final order A', async () => {
    const a = await newOrder(`RJ-${suffix}-A`, place('Duisburg', 'DE'), place('Lille', 'FR'));
    const b = await newOrder(`RJ-${suffix}-B`, place('Duisburg', 'DE'), place('Vienna', 'AT'));
    const rec = await extracted('pod-noref-unmatched');

    // a spy queue that honours the singleton key like pg-boss does inside the window
    const jobs: { data: object; key: string }[] = [];
    const seen = new Set<string>();
    const send = vi.fn(async (_queue: string, data: object, options: Record<string, unknown>) => {
      const key = String(options.singletonKey);
      if (seen.has(key)) return null;
      seen.add(key);
      jobs.push({ data, key });
      return key;
    });
    const real = await actual();
    spy.mockImplementation((id, trigger, orderId) => real.scheduleRouteCheck(id, trigger, orderId, { send }));

    for (const order of [a, b, a]) expect((await link(rec.id, { orderId: order.id })).status).toBe(200);
    expect((await load(rec.id)).orderId).toBe(a.id);
    expect(send).toHaveBeenCalledTimes(3);
    expect(jobs.map((j) => j.key)).toEqual([`${rec.id}:linked:${a.id}`, `${rec.id}:linked:${b.id}`]);

    // run the worker over the queued jobs in order; it always reads the current record
    for (const j of jobs) await routeHandler([job(j.key, j.data)]);
    const stored = routeCheckResultSchema.parse((await load(rec.id)).routeCheck);
    expect(stored.countries).toMatchObject({ start: 'DE', end: 'FR' });
    expect(stored.input?.source).toBe('order');
  });
});
