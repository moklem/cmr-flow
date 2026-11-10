import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as ROUTE } from '@/app/api/internal/office/cmrs/[id]/route/route';
import { hashPassword } from '@/lib/auth/scrypt';
import { SESSION_COOKIE, signSession } from '@/lib/auth/session';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { createCmr, mutate } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { loadBorderIndex } from '@/lib/route/borders';
import { memoryRouteStore } from '@/lib/route/cache';
import { defaultCheckDeps, type CheckDeps } from '@/lib/route/check';
import type { ProviderRoute } from '@/lib/route/provider-types';
import type { RouteProvider } from '@/lib/route/providers';
import { buildRulesData } from '@/lib/route/rules-data';
import { routeCheckResultSchema } from '@/lib/route/schema';
import { seedOrders } from '@/prisma/seed-data/orders';
import { captureInput, page, testAttestation, TEST_URL } from './helpers';

// FR-R-04, D-08: re-run, override and reset over the office endpoint. The provider is a fake and
// defaultCheckDeps is mocked, so ORS_API_KEY is irrelevant and nothing touches the network.

vi.mock('@/lib/route/check', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/route/check')>();
  return { ...actual, defaultCheckDeps: vi.fn() };
});

process.env.DATABASE_URL = TEST_URL;
process.env.APP_BASE_URL = 'http://localhost:3000';
const ORIGIN = 'http://localhost:3000';

const db = createPrismaClient(TEST_URL, 8);
const suffix = randomBytes(4).toString('hex');
const CLERK = `routeep_${suffix}`;
let cookie = '';
let orderId = '';

const RAW = {
  parties: [
    { iso2: 'DE', inForceDate: '2022-04-05' },
    { iso2: 'FR', inForceDate: '2020-01-01' },
  ],
  euMembers: ['DE', 'FR', 'NL', 'BE', 'AT'],
  knownCountries: new Set(['DE', 'FR', 'NL', 'BE', 'AT', 'BA']),
  checkedOn: { parties: '2026-10-30', euMembers: '2026-11-02', rules: '2026-11-02' },
  meta: { version: 'test.1', staleAfterDays: 90, eftiFrom: '2027-07-09', sources: [] },
};
const ROUTE_FIXTURE: ProviderRoute = {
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
const provider: RouteProvider = { name: 'fixture', route: async () => ROUTE_FIXTURE };
const fakeDeps = (): CheckDeps => ({
  providers: [provider],
  store: memoryRouteStore(),
  borders: loadBorderIndex(),
  rules: buildRulesData(RAW, { today: '2026-11-10', euTransitOk: true, now: new Date() }),
});

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
function call(id: string, body: unknown, opts: { cookie?: string | null; origin?: string | null } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const origin = opts.origin === undefined ? ORIGIN : opts.origin;
  if (origin) headers.origin = origin;
  const c = opts.cookie === undefined ? cookie : opts.cookie;
  if (c) headers.cookie = c;
  return ROUTE(
    new Request(`${ORIGIN}/api/internal/office/cmrs/${id}/route`, { method: 'POST', headers, body: JSON.stringify(body) }),
    ctx(id),
  );
}

let seedNo = 9000;
async function linkedRecord(approved = false) {
  const { record } = await createCmr(
    captureInput({ pages: [page(seedNo++)], meta: { qualityOverrides: [], attestation: testAttestation() } }),
    { db },
  );
  await mutate(
    record.id,
    { kind: 'office_user', label: CLERK },
    () => ({
      events: [{ type: 'office_edit', payload: { test: 'route endpoint setup' } }],
      projection: {
        reviewStatus: approved ? 'APPROVED' : 'NEEDS_REVIEW',
        ...(approved ? { decidedAt: new Date(), decidedBy: 'office' as const } : {}),
        orderId,
        matchStatus: 'MATCHED' as const,
      },
    }),
    { db },
  );
  return record;
}

const load = (id: string) => db.cmrRecord.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  await getBoss();
  const { dsvOrderId: _ignored, ...rest } = seedOrders(new Date())[0]!;
  void _ignored;
  orderId = (
    await db.order.create({
      data: {
        dsvOrderId: `RE-${suffix}`,
        ...rest,
        takingOverPlace: { address: 'Teststrasse 1', postcode: '47119', city: 'Duisburg', countryIso2: 'DE' },
        deliveryPlace: { address: 'Teststrasse 2', postcode: '59000', city: 'Lille', countryIso2: 'FR' },
        plannedPickupDate: new Date('2026-11-16T08:00:00.000Z'),
      },
      select: { id: true },
    })
  ).id;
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
  vi.mocked(defaultCheckDeps).mockReset();
  vi.mocked(defaultCheckDeps).mockImplementation(fakeDeps);
});

describe('POST /api/internal/office/cmrs/{id}/route', () => {
  it('answers 401 without a session and 403 for a foreign or missing Origin', async () => {
    const rec = await linkedRecord();
    expect((await call(rec.id, { action: 'rerun' }, { cookie: null })).status).toBe(401);
    expect((await call(rec.id, { action: 'rerun' }, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await call(rec.id, { action: 'rerun' }, { origin: null })).status).toBe(403);
    expect((await load(rec.id)).routeCheck).toBeNull();
  });

  it('answers 400 VALIDATION_ERROR for invalid bodies', async () => {
    const rec = await linkedRecord();
    for (const bad of [
      {},
      { action: 'nope' },
      { action: 'override' },
      { action: 'override', transit: ['ABC'], reason: 'detour' },
      { action: 'override', transit: ['A'], reason: 'detour' },
      { action: 'override', transit: ['AT'], reason: 'x'.repeat(201) },
      { action: 'override', transit: Array.from({ length: 21 }, () => 'AT'), reason: 'detour' },
      { action: 'override', transit: 'AT', reason: 'detour' },
    ]) {
      const res = await call(rec.id, bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('answers 404 NOT_FOUND for an unknown record', async () => {
    for (const body of [{ action: 'rerun' }, { action: 'override', transit: ['AT'], reason: 'detour' }, { action: 'reset' }]) {
      const res = await call('no-such-record', body);
      expect(res.status).toBe(404);
      expect((await res.json()).error.code).toBe('NOT_FOUND');
    }
  });

  it('answers 409 NO_ROUTE_INPUT for a record that has neither an order nor data', async () => {
    const { record } = await createCmr(
      captureInput({ pages: [page(seedNo++)], meta: { qualityOverrides: [], attestation: testAttestation() } }),
      { db },
    );
    const res = await call(record.id, { action: 'rerun' });
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('NO_ROUTE_INPUT');
  });

  it('rerun runs and awaits a check and returns routeCheck, routeVerdict and changed', async () => {
    const rec = await linkedRecord();
    const res = await call(rec.id, { action: 'rerun' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body.changed).toBe(true);
    const stored = routeCheckResultSchema.parse(body.routeCheck);
    expect(stored.countries).toMatchObject({ start: 'DE', end: 'FR' });
    expect(body.routeVerdict).toBe(stored.verdict);
    expect((await load(rec.id)).routeVerdict).toBe(stored.verdict);
    // a manual re-run always writes an event, even when nothing changed
    expect((await (await call(rec.id, { action: 'rerun' })).json()).changed).toBe(true);
  });

  it('answers 422 UNKNOWN_COUNTRY and accepts an override without a reason', async () => {
    const rec = await linkedRecord();
    const unknown = await call(rec.id, { action: 'override', transit: ['AT', 'ZZ'], reason: 'detour' });
    expect(unknown.status).toBe(422);
    const err = (await unknown.json()).error;
    expect(err.code).toBe('UNKNOWN_COUNTRY');
    expect(err.details).toEqual({ codes: ['ZZ'] });
    expect((await load(rec.id)).routeCheck).toBeNull();
    // the reason is optional: a body without one is accepted
    const noReason = await call(rec.id, { action: 'override', transit: ['AT'] });
    expect(noReason.status).toBe(200);
    expect((await load(rec.id)).routeCheck).toMatchObject({ override: { transit: ['AT'], reason: '' } });
  });

  it('override stores the list with author and reason; reset clears it; the approval stays', async () => {
    const rec = await linkedRecord(true);
    const before = await load(rec.id);

    const over = await call(rec.id, { action: 'override', transit: ['ba'], reason: 'Driver reports detour' });
    expect(over.status).toBe(200);
    const o = await over.json();
    expect(o.changed).toBe(true);
    expect(o.routeCheck.override).toMatchObject({ transit: ['BA'], reason: 'Driver reports detour', by: CLERK });
    expect(o.routeCheck.countries.transit.map((t: { iso2: string }) => t.iso2)).toEqual(['BA']);
    expect(o.routeCheck.route.overridden).toBe(true);

    const mid = await load(rec.id);
    expect(mid.reviewStatus).toBe('APPROVED');
    expect(mid.decidedAt).toEqual(before.decidedAt);
    expect(mid.currentVersion).toBe(before.currentVersion);
    expect(mid.routeVerdict).toBe(o.routeVerdict);

    const reset = await call(rec.id, { action: 'reset' });
    expect(reset.status).toBe(200);
    const r = await reset.json();
    expect(r.changed).toBe(true);
    expect(r.routeCheck.override ?? null).toBeNull();
    expect(r.routeCheck.route.overridden).toBe(false);

    const again = await (await call(rec.id, { action: 'reset' })).json();
    expect(again.changed).toBe(false);
    expect((await load(rec.id)).reviewStatus).toBe('APPROVED');
    expect((await verifyRecord(rec.id, db)).valid).toBe(true);
  });
});
