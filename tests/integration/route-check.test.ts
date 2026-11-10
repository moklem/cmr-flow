import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/errors';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { emptyCmrFields, emptyGoodsLine } from '@/lib/cmr/schema';
import { createCmr, mutate } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { loadBorderIndex } from '@/lib/route/borders';
import { geoKey, memoryRouteStore, prismaRouteStore, routeKey } from '@/lib/route/cache';
import type { CheckDeps } from '@/lib/route/check';
import type { ProviderRoute } from '@/lib/route/provider-types';
import { orsProvider, type RouteProvider } from '@/lib/route/providers';
import { applyTransitOverride, loadCheckInput, resetTransitOverride, runRouteCheck } from '@/lib/route/record';
import { buildRulesData } from '@/lib/route/rules-data';
import { routeCheckResultSchema } from '@/lib/route/schema';
import { FIRING_EVENT_TYPES } from '@/lib/webhooks/events';
import { seedOrders } from '@/prisma/seed-data/orders';
import { captureInput, page, testAttestation, TEST_URL } from './helpers';

// FR-R-04, D-05, D-08, D-19: the route check is stored through the kernel, without a version, a
// webhook or a reopened approval. Providers are fakes; nothing here touches the network.

process.env.DATABASE_URL = TEST_URL;
process.env.APP_BASE_URL = 'http://localhost:3000';

const db = createPrismaClient(TEST_URL, 10);
const suffix = randomBytes(4).toString('hex');
const CLERK = { username: `routeclerk_${suffix}` };
const OFFICE = { kind: 'office_user' as const, label: CLERK.username };

const RAW = {
  parties: [
    { iso2: 'DE', inForceDate: '2022-04-05' },
    { iso2: 'FR', inForceDate: '2020-01-01' },
    { iso2: 'NL', inForceDate: '2011-06-05' },
  ],
  euMembers: ['DE', 'FR', 'NL', 'BE', 'AT'],
  knownCountries: new Set(['DE', 'FR', 'NL', 'BE', 'AT', 'CH', 'BA']),
  checkedOn: { parties: '2026-10-30', euMembers: '2026-11-02', rules: '2026-11-02' },
  meta: { version: 'test.1', staleAfterDays: 90, eftiFrom: '2027-07-09', sources: [] },
};

const borders = loadBorderIndex();
let tick = 0;
/** A new `now` on every call, so two otherwise equal results differ in evaluatedAt. */
function deps(providers: RouteProvider[]): CheckDeps {
  const now = new Date(Date.UTC(2026, 10, 10, 8, 0, 0, ++tick));
  return {
    providers,
    store: memoryRouteStore(),
    borders,
    rules: buildRulesData(RAW, { today: '2026-11-10', euTransitOk: true, now }),
  };
}

// Duisburg (DE) to Lille (FR) via Brussels: BE is crossed, DE and FR are the declared ends.
const DUISBURG_LILLE: ProviderRoute = {
  distanceKm: 330,
  durationH: 4.6,
  ferry: false,
  ferryKm: 0,
  geometry: [
    [6.76, 51.43],
    [6.17, 51.37],
    [5.5, 51.2],
    [4.4, 51.2],
    [4.35, 50.85],
    [3.06, 50.63],
  ],
  from: { lat: 51.43, lon: 6.76 },
  to: { lat: 50.63, lon: 3.06 },
  provider: 'fixture',
  geocodeQuality: 'street',
};
const fake = (route: ProviderRoute | null = DUISBURG_LILLE): RouteProvider => ({ name: 'fixture', route: async () => route });

const place = (city: string, countryIso2: string) => ({ address: 'Teststrasse 1', postcode: '10000', city, countryIso2 });

let orderId = '';
let beDeOrderId = '';
let sub: { id: string };

async function newOrder(dsvOrderId: string, from: ReturnType<typeof place>, to: ReturnType<typeof place>, extra: object = {}) {
  const { dsvOrderId: _ignored, ...rest } = seedOrders(new Date())[0]!;
  void _ignored;
  return db.order.create({
    data: {
      dsvOrderId,
      ...rest,
      takingOverPlace: from,
      deliveryPlace: to,
      plannedPickupDate: new Date('2026-11-16T08:00:00.000Z'),
      dangerousGoods: false,
      consigneeAcceptsDigital: true,
      ...extra,
    },
    select: { id: true },
  });
}

let seedNo = 5000;
/** A record in NEEDS_REVIEW (or APPROVED), optionally linked and with places in its version. */
async function record(opts: {
  orderId?: string;
  from?: [string, string] | null;
  to?: [string, string] | null;
  date?: string;
  adr?: string;
  approved?: boolean;
} = {}) {
  const { record: rec } = await createCmr(
    captureInput({ pages: [page(seedNo++)], meta: { qualityOverrides: [], attestation: testAttestation() } }),
    { db },
  );
  const data = emptyCmrFields();
  const field = (value: string) => ({ value, confidence: 1, source: 'office' as const });
  if (opts.from !== null) {
    const [city, c] = opts.from ?? ['Duisburg', 'DE'];
    data.takingOver.place.city = field(city);
    data.takingOver.place.countryIso2 = field(c);
  }
  if (opts.to !== null) {
    const [city, c] = opts.to ?? ['Lille', 'FR'];
    data.delivery.place.city = field(city);
    data.delivery.place.countryIso2 = field(c);
  }
  if (opts.date) data.takingOver.date = field(opts.date);
  if (opts.adr) {
    const line = emptyGoodsLine();
    line.adr.unNumber = field(opts.adr);
    data.goods = [line];
  }
  await mutate(
    rec.id,
    OFFICE,
    () => ({
      version: { data, reason: 'office_edit' },
      events: [{ type: 'office_edit', payload: { test: 'route-check setup' } }],
      projection: {
        reviewStatus: opts.approved ? 'APPROVED' : 'NEEDS_REVIEW',
        ...(opts.approved ? { decidedAt: new Date('2026-11-09T10:00:00.000Z'), decidedBy: 'office' as const } : {}),
        ...(opts.orderId ? { orderId: opts.orderId, matchStatus: 'MATCHED' as const } : {}),
      },
    }),
    { db },
  );
  return rec;
}

const load = (id: string) => db.cmrRecord.findUniqueOrThrow({ where: { id } });
const events = (id: string, type: string) => db.auditEvent.findMany({ where: { cmrId: id, type }, orderBy: { seq: 'asc' } });
const valid = async (id: string) => expect((await verifyRecord(id, db)).valid).toBe(true);
const hooks = (id: string) => db.webhookDelivery.count({ where: { cmrId: id } });

beforeAll(async () => {
  await getBoss();
  orderId = (await newOrder(`RC-${suffix}-1`, place('Duisburg', 'DE'), place('Lille', 'FR'))).id;
  beDeOrderId = (await newOrder(`RC-${suffix}-2`, place('Antwerp', 'BE'), place('Aachen', 'DE'))).id;
  sub = await db.webhookSubscription.create({
    data: { url: 'https://hooks.example.test/route', events: [...FIRING_EVENT_TYPES], secret: 'test-secret-1234567890' },
    select: { id: true },
  });
});

afterAll(async () => {
  await db.webhookSubscription.update({ where: { id: sub.id }, data: { active: false } });
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('loadCheckInput', () => {
  it('uses the order places, the UTC pickup date and the order flags for a linked record', async () => {
    const rec = await record({ orderId });
    const input = await loadCheckInput(rec.id, db);
    expect(input).toMatchObject({
      takingOver: { city: 'Duisburg', countryIso2: 'DE' },
      delivery: { city: 'Lille', countryIso2: 'FR' },
      transportDate: '2026-11-16',
      dangerousGoods: false,
      consigneeAcceptsDigital: true,
      source: 'order',
    });
  });

  it('follows the order flags (dangerous goods, no digital consignee)', async () => {
    const adr = await newOrder(`RC-${suffix}-adr`, place('Duisburg', 'DE'), place('Lille', 'FR'), {
      dangerousGoods: true,
      consigneeAcceptsDigital: false,
    });
    const rec = await record({ orderId: adr.id });
    expect(await loadCheckInput(rec.id, db)).toMatchObject({ dangerousGoods: true, consigneeAcceptsDigital: false });
  });

  it('falls back to the CMR places for an unlinked record: printed date, ADR from the goods, source cmr', async () => {
    const rec = await record({ date: '2026-11-17', adr: '1203' });
    expect(await loadCheckInput(rec.id, db)).toMatchObject({
      takingOver: { city: 'Duisburg', countryIso2: 'DE' },
      delivery: { city: 'Lille', countryIso2: 'FR' },
      transportDate: '2026-11-17',
      dangerousGoods: true,
      consigneeAcceptsDigital: true,
      source: 'cmr',
    });
  });

  it('uses the capture date when the printed date is not YYYY-MM-DD', async () => {
    const rec = await record({ date: '17.11.2026' });
    const row = await load(rec.id);
    const input = await loadCheckInput(rec.id, db);
    expect(input.transportDate).toBe(row.capturedAt.toISOString().slice(0, 10));
    expect(input.dangerousGoods).toBe(false);
  });

  it('answers 409 NO_ROUTE_INPUT without a country, without data and for an unknown record 404', async () => {
    const noCountry = await record({ to: null });
    await expect(loadCheckInput(noCountry.id, db)).rejects.toMatchObject({ status: 409, code: 'NO_ROUTE_INPUT' });

    const { record: processing } = await createCmr(
      captureInput({ pages: [page(seedNo++)], meta: { qualityOverrides: [], attestation: testAttestation() } }),
      { db },
    );
    await expect(loadCheckInput(processing.id, db)).rejects.toMatchObject({ status: 409, code: 'NO_ROUTE_INPUT' });
    await expect(runRouteCheck(processing.id, { trigger: 'rerun', deps: deps([]), db })).rejects.toMatchObject({
      status: 409,
      code: 'NO_ROUTE_INPUT',
    });
    await expect(loadCheckInput('does-not-exist', db)).rejects.toBeInstanceOf(ApiError);
  });
});

describe('runRouteCheck: stored through the kernel (D-05, D-19)', () => {
  it('stores the result and the verdict with one hash-chained route_checked event and no version or webhook', async () => {
    const rec = await record({ orderId });
    const before = await load(rec.id);
    const hooksBefore = await hooks(rec.id);

    const res = await runRouteCheck(rec.id, { trigger: 'linked', deps: deps([fake()]), db });
    expect(res.changed).toBe(true);

    const after = await load(rec.id);
    const stored = routeCheckResultSchema.parse(after.routeCheck);
    expect(stored.input?.source).toBe('order');
    expect(stored.countries).toMatchObject({ start: 'DE', end: 'FR' });
    expect(stored.countries.transit.map((t) => t.iso2)).toContain('BE');
    expect(stored.route).toMatchObject({ quality: 'routed', provider: 'fixture' });
    expect(after.routeVerdict).toBe(stored.verdict);
    expect(stored.override ?? null).toBeNull();

    // untouched: review decision, flags, version, webhooks
    expect(after.reviewStatus).toBe(before.reviewStatus);
    expect(after.flagCodes).toEqual(before.flagCodes);
    expect(after.currentVersion).toBe(before.currentVersion);
    expect(await hooks(rec.id)).toBe(hooksBefore);

    const evs = await events(rec.id, 'route_checked');
    expect(evs).toHaveLength(1);
    expect(evs[0]!.payload).toMatchObject({
      trigger: 'linked',
      verdict: stored.verdict,
      quality: 'routed',
      provider: 'fixture',
      start: 'DE',
      end: 'FR',
      ferry: false,
      rulesVersion: 'test.1',
    });
    expect((evs[0]!.payload as { resultSha256: string }).resultSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(after.headSeq).toBe(before.headSeq + 1);
    await valid(rec.id);
  });

  it('writes nothing for an equal automatic result (evaluatedAt ignored) but always for a rerun', async () => {
    const rec = await record({ orderId });
    await runRouteCheck(rec.id, { trigger: 'linked', deps: deps([fake()]), db });
    const head = (await load(rec.id)).headSeq;

    const again = await runRouteCheck(rec.id, { trigger: 'extracted', deps: deps([fake()]), db });
    expect(again.changed).toBe(false);
    expect((await load(rec.id)).headSeq).toBe(head);

    const rerun = await runRouteCheck(rec.id, { trigger: 'rerun', deps: deps([fake()]), actor: OFFICE, db });
    expect(rerun.changed).toBe(true);
    expect((await load(rec.id)).headSeq).toBe(head + 1);
    expect((await events(rec.id, 'route_checked')).map((e) => (e.payload as { trigger: string }).trigger)).toEqual([
      'linked',
      'rerun',
    ]);
    await valid(rec.id);
  });

  it('writes again when the result really changes', async () => {
    const rec = await record({ orderId });
    await runRouteCheck(rec.id, { trigger: 'linked', deps: deps([fake()]), db });
    const changed = await runRouteCheck(rec.id, { trigger: 'extracted', deps: deps([]), db });
    expect(changed.changed).toBe(true);
    expect(changed.result.route.quality).toBe('countries_only');
  });

  it('works without a provider for BE to DE and records a countries_only result', async () => {
    const rec = await record({ orderId: beDeOrderId });
    const res = await runRouteCheck(rec.id, { trigger: 'linked', deps: deps([]), db });
    expect(res.result.route).toMatchObject({ quality: 'countries_only', provider: 'none' });
    expect(res.result.countries).toMatchObject({ start: 'BE', end: 'DE', transit: [] });
  });

  it('uses the CMR places for an unlinked record and says source cmr', async () => {
    const rec = await record({});
    const res = await runRouteCheck(rec.id, { trigger: 'rerun', deps: deps([fake()]), actor: OFFICE, db });
    expect(res.result.input?.source).toBe('cmr');
    expect(routeCheckResultSchema.parse((await load(rec.id)).routeCheck).input?.source).toBe('cmr');
    await valid(rec.id);
  });
});

describe('transit override (D-08, D-19)', () => {
  it('stores an audited override on an approved record without a version, a webhook or a reopen', async () => {
    const rec = await record({ orderId, approved: true });
    await runRouteCheck(rec.id, { trigger: 'linked', deps: deps([fake()]), db });
    const before = await load(rec.id);
    const hooksBefore = await hooks(rec.id);
    const computedTransit = routeCheckResultSchema.parse(before.routeCheck).countries.transit.map((t) => t.iso2);

    const res = await applyTransitOverride(rec.id, CLERK, { transit: ['at', ' ch ', 'AT'], reason: '  Driver reports a detour  ' }, { deps: deps([fake()]), db });
    expect(res.changed).toBe(true);
    expect(res.result.route.overridden).toBe(true);
    expect(res.result.countries.transit.map((t) => t.iso2)).toEqual(['AT', 'CH']);
    expect(res.result.override).toMatchObject({ transit: ['AT', 'CH'], reason: 'Driver reports a detour', by: CLERK.username });

    const after = await load(rec.id);
    expect(after.reviewStatus).toBe('APPROVED');
    expect(after.decidedAt).toEqual(before.decidedAt);
    expect(after.currentVersion).toBe(before.currentVersion);
    expect(await hooks(rec.id)).toBe(hooksBefore);
    expect(after.routeVerdict).toBe(res.result.verdict);
    expect(routeCheckResultSchema.parse(after.routeCheck).override?.transit).toEqual(['AT', 'CH']);

    const evs = await events(rec.id, 'route_override');
    expect(evs).toHaveLength(1);
    expect(evs[0]!.payload).toEqual({ transit: ['AT', 'CH'], reason: 'Driver reports a detour', previous: computedTransit });
    await valid(rec.id);
  });

  it('creates no webhook rows for a subscriber of every event', async () => {
    const rec = await record({ orderId });
    await applyTransitOverride(rec.id, CLERK, { transit: ['BA'], reason: 'Detour via Bosnia' }, { deps: deps([fake()]), db });
    await runRouteCheck(rec.id, { trigger: 'rerun', deps: deps([fake()]), actor: OFFICE, db });
    const rows = await db.webhookDelivery.findMany({ where: { cmrId: rec.id }, select: { event: true } });
    expect(rows.map((r) => r.event)).not.toContain('route_override');
    expect(rows.map((r) => r.event)).not.toContain('route_checked');
  });

  it('rejects unknown country codes with 422 UNKNOWN_COUNTRY and bad reasons with 422 REASON_REQUIRED, before any network call', async () => {
    const rec = await record({ orderId });
    let calls = 0;
    const counting: RouteProvider = { name: 'fixture', route: async () => (calls++, DUISBURG_LILLE) };
    const head = (await load(rec.id)).headSeq;

    await expect(
      applyTransitOverride(rec.id, CLERK, { transit: ['AT', 'ZZ', 'X1'], reason: 'detour' }, { deps: deps([counting]), db }),
    ).rejects.toMatchObject({ status: 422, code: 'UNKNOWN_COUNTRY', details: { codes: ['ZZ', 'X1'] } });
    for (const reason of ['', '  ', 'ab', 'x'.repeat(201)]) {
      await expect(
        applyTransitOverride(rec.id, CLERK, { transit: ['AT'], reason }, { deps: deps([counting]), db }),
      ).rejects.toMatchObject({ status: 422, code: 'REASON_REQUIRED' });
    }
    expect(calls).toBe(0);
    expect((await load(rec.id)).headSeq).toBe(head);
  });

  it('survives a later re-run; reset clears it, recomputes from the route and is audited; a second reset writes nothing', async () => {
    const rec = await record({ orderId });
    await runRouteCheck(rec.id, { trigger: 'linked', deps: deps([fake()]), db });
    await applyTransitOverride(rec.id, CLERK, { transit: ['AT'], reason: 'Driver reports a detour' }, { deps: deps([fake()]), db });

    const rerun = await runRouteCheck(rec.id, { trigger: 'rerun', deps: deps([fake()]), actor: OFFICE, db });
    expect(rerun.result.override?.transit).toEqual(['AT']);
    expect(rerun.result.countries.transit.map((t) => t.iso2)).toEqual(['AT']);

    const reset = await resetTransitOverride(rec.id, CLERK, { deps: deps([fake()]), db });
    expect(reset.changed).toBe(true);
    expect(reset.result.override ?? null).toBeNull();
    expect(reset.result.route.overridden).toBe(false);
    expect(reset.result.countries.transit.map((t) => t.iso2)).toContain('BE');
    const stored = await load(rec.id);
    expect(stored.routeVerdict).toBe(reset.result.verdict);

    const evs = await events(rec.id, 'route_override');
    expect(evs).toHaveLength(2);
    expect(evs[1]!.payload).toEqual({ transit: null, reason: null, previous: ['AT'] });

    const head = stored.headSeq;
    const second = await resetTransitOverride(rec.id, CLERK, { deps: deps([fake()]), db });
    expect(second.changed).toBe(false);
    expect((await load(rec.id)).headSeq).toBe(head);
    await valid(rec.id);
  });

  it('reset without any stored check answers 409 NO_ROUTE_CHECK', async () => {
    const rec = await record({ orderId });
    await expect(resetTransitOverride(rec.id, CLERK, { deps: deps([]), db })).rejects.toMatchObject({
      status: 409,
      code: 'NO_ROUTE_CHECK',
    });
  });
});

describe('prismaRouteStore against Postgres (plan 05 left it type-checked only)', () => {
  const store = prismaRouteStore(db);
  const geo = {
    found: true,
    lat: 51.43,
    lon: 6.76,
    confidence: 1,
    layer: 'address',
    quality: 'address',
    label: 'Teststrasse 1, Duisburg',
  };

  it('round-trips geocode and route entries and overwrites on a second put', async () => {
    const key = `test|${suffix}|geo`;
    expect(await store.getGeo(key)).toBeNull();
    await store.putGeo(key, geo);
    expect(await store.getGeo(key)).toEqual(geo);
    await store.putGeo(key, { ...geo, lat: 51.5 });
    expect((await store.getGeo(key))?.lat).toBe(51.5);
    await store.putGeo(`${key}-empty`, { found: false, lat: null, lon: null, confidence: null, layer: null, quality: null, label: null });
    expect((await store.getGeo(`${key}-empty`))?.found).toBe(false);

    const rkey = `test-${suffix}-route`;
    const entry = { distanceKm: 12.5, durationH: 0.5, ferry: true, ferryKm: 1.5, geometry: [[1, 2], [3, 4]] as [number, number][], provider: 'ors' };
    await store.putRoute(rkey, entry);
    expect(await store.getRoute(rkey)).toEqual(entry);
    await store.putRoute(rkey, { ...entry, distanceKm: 99 });
    expect((await store.getRoute(rkey))?.distanceKm).toBe(99);
  });

  it('reads an expired row as missing', async () => {
    const key = `test|${suffix}|expired`;
    await db.geoCache.create({ data: { key, ...geo, expiresAt: new Date(Date.now() - 1000) } });
    expect(await store.getGeo(key)).toBeNull();
    const rkey = `test-${suffix}-route-expired`;
    await db.routeCache.create({
      data: { key: rkey, distanceKm: 1, durationH: 1, ferry: false, ferryKm: 0, geometry: [[1, 2]], provider: 'ors', expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await store.getRoute(rkey)).toBeNull();
  });

  it('serves a whole route check from cached rows without any fetch (the real provider on the Postgres store)', async () => {
    const from = place('Duisburg', 'DE');
    const to = place('Lille', 'FR');
    const a = { lat: 51.43, lon: 6.76 };
    const b = { lat: 50.63, lon: 3.06 };
    await store.putGeo(geoKey(from), { ...geo, lat: a.lat, lon: a.lon });
    await store.putGeo(geoKey(to), { ...geo, lat: b.lat, lon: b.lon, label: 'Lille' });
    await store.putRoute(routeKey(a, b), {
      distanceKm: 330,
      durationH: 4.6,
      ferry: false,
      ferryKm: 0,
      geometry: DUISBURG_LILLE.geometry,
      provider: 'ors',
    });
    const fetchSpy = vi.fn(async () => {
      throw new Error('network must not be used');
    });
    const provider = orsProvider({ apiKey: 'unused-test-key', fetch: fetchSpy as unknown as typeof fetch, store, index: borders });
    const rec = await record({ orderId });
    const res = await runRouteCheck(rec.id, { trigger: 'rerun', deps: { ...deps([provider]), store }, actor: OFFICE, db });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res.result.route).toMatchObject({ quality: 'routed', provider: 'ors', distanceKm: 330 });
    expect(res.result.countries.transit.map((t) => t.iso2)).toContain('BE');
    await valid(rec.id);
  });
});
