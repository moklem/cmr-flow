import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { generateApiKey } from '@/lib/api/v1/keys';
import { handleRouteCheck } from '@/lib/api/v1/route-check';
import { routeCheckApiResultSchema, routeCheckRequestSchema } from '@/lib/api/v1/spec/route-check';
import { POST } from '@/app/api/v1/route-check/route';
import { ROUTE_ADVISORY_EN } from '@/lib/legal/labels';
import { buildBorderIndex, type BorderCollection } from '@/lib/route/borders';
import { memoryRouteStore } from '@/lib/route/cache';
import { checkRoute, defaultCheckDeps, type CheckDeps } from '@/lib/route/check';
import type { ProviderRoute } from '@/lib/route/provider-types';
import type { RouteProvider } from '@/lib/route/providers';
import type { RulesData } from '@/lib/route/types';
import { TEST_URL } from './helpers';

// FR-R-07: POST /api/v1/route-check is stateless and advisory.

process.env.DATABASE_URL = TEST_URL;

const db = createPrismaClient(TEST_URL, 4);
const suffix = randomBytes(4).toString('hex');

// Hand-built data, no network, no files: DE -> BE -> NL on three vertical strips.
const strip = (x0: number, x1: number) => [
  [
    [x0, 50],
    [x1, 50],
    [x1, 52],
    [x0, 52],
    [x0, 50],
  ],
];
const borders: BorderCollection = {
  type: 'FeatureCollection',
  features: [
    { properties: { ISO_A2_EH: 'NL' }, geometry: { type: 'Polygon', coordinates: strip(2, 4) } },
    { properties: { ISO_A2_EH: 'BE' }, geometry: { type: 'Polygon', coordinates: strip(4, 6) } },
    { properties: { ISO_A2_EH: 'DE' }, geometry: { type: 'Polygon', coordinates: strip(6, 8) } },
  ],
};
const rules: RulesData = {
  parties: [
    { iso2: 'NL', inForceDate: '2011-06-05' },
    { iso2: 'DE', inForceDate: '2022-04-05' },
  ],
  euMembers: ['NL', 'BE', 'DE'],
  euTransitOk: true,
  checkedOn: { parties: '2026-10-30', euMembers: '2026-11-02', rules: '2026-11-02' },
  rulesVersion: 'test.1',
  staleAfterDays: 90,
  eftiFrom: '2027-07-09',
  today: '2026-11-10',
  evaluatedAt: '2026-11-10T08:00:00.000Z',
  knownCountries: new Set(['NL', 'BE', 'DE']),
  sources: [],
};
const route: ProviderRoute = {
  distanceKm: 420.5,
  durationH: 5.5,
  ferryKm: 0,
  geometry: [
    [7.5, 51],
    [2.5, 51],
  ],
  from: { lat: 51, lon: 7.5 },
  to: { lat: 51, lon: 2.5 },
  provider: 'ors',
  geocodeQuality: 'street',
};
const provider: RouteProvider = { name: 'ors', route: vi.fn(async () => route) };
const deps = (): CheckDeps => ({
  providers: [provider],
  store: memoryRouteStore(),
  borders: buildBorderIndex(borders),
  rules,
});

const body = {
  takingOver: { city: 'Koeln', countryIso2: 'DE' },
  delivery: { city: 'Rotterdam', countryIso2: 'NL' },
  transportDate: '2026-11-12',
  dangerousGoods: true,
  consigneeAcceptsDigital: false,
};

describe('handleRouteCheck', () => {
  it('equals a direct checkRoute result and adds advisory text and messages; no input, no override', async () => {
    const parsed = routeCheckRequestSchema.parse(body);
    const api = await handleRouteCheck(parsed, deps());
    const direct = await checkRoute({ ...parsed, source: 'order' }, deps());

    expect(api.verdict).toBe(direct.verdict);
    expect(api.countries).toEqual(direct.countries);
    expect(api.countries.transit.map((t) => t.iso2)).toEqual(['BE']);
    expect(api.reasons.map((r) => r.ruleId)).toEqual(direct.reasons.map((r) => r.ruleId));
    expect(api.reasons.map((r) => r.ruleId)).toEqual(expect.arrayContaining(['R3', 'R6', 'R7']));
    expect(api.advisory).toBe(ROUTE_ADVISORY_EN);
    for (const r of api.reasons) expect(r.message.length).toBeGreaterThan(5);
    for (const f of api.flags) expect(f.message.length).toBeGreaterThan(5);
    expect(api).not.toHaveProperty('input');
    expect(api).not.toHaveProperty('override');
    expect(routeCheckApiResultSchema.safeParse(api).success).toBe(true);
  });

  it('a transit override is applied but never returned, neither by nor reason', async () => {
    const parsed = routeCheckRequestSchema.parse({ ...body, transitOverride: ['fr'] });
    const api = await handleRouteCheck(parsed, deps());
    expect(api.countries.transit.map((t) => t.iso2)).toEqual(['FR']);
    expect(api.route.overridden).toBe(true);
    expect(JSON.stringify(api)).not.toContain('"override"');
    expect(JSON.stringify(api)).not.toContain('"by"');
    expect(JSON.stringify(api)).not.toContain('"reason"');
  });

  it('refuses unknown country codes with 422 UNKNOWN_COUNTRY (override and places)', async () => {
    await expect(
      handleRouteCheck(routeCheckRequestSchema.parse({ ...body, transitOverride: ['QQ'] }), deps()),
    ).rejects.toMatchObject({ status: 422, code: 'UNKNOWN_COUNTRY' });
    await expect(
      handleRouteCheck(
        routeCheckRequestSchema.parse({ ...body, delivery: { countryIso2: 'ZZ' } }),
        deps(),
      ),
    ).rejects.toMatchObject({ status: 422, code: 'UNKNOWN_COUNTRY' });
  });
});

describe('POST /api/v1/route-check', () => {
  let apiKey = '';
  let keyId = '';
  let ip = 0;

  beforeAll(async () => {
    const k = generateApiKey();
    const row = await db.apiKey.create({
      data: { name: `api-rc-${suffix}`, hash: k.hash, prefix: k.prefix },
    });
    apiKey = k.key;
    keyId = row.id;
  });

  afterAll(async () => {
    await db.apiKey.deleteMany({ where: { id: keyId } });
    await db.$disconnect();
  });

  const post = (payload: unknown, key: string | null = apiKey) => {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-forwarded-for': `10.66.0.${++ip}`,
    };
    if (key) headers.authorization = `Bearer ${key}`;
    return POST(
      new Request('http://localhost:3000/api/v1/route-check', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      }),
    );
  };

  const counts = async () => ({
    cmr: await db.cmrRecord.count(),
    events: await db.auditEvent.count(),
    versions: await db.cmrVersion.count(),
    orders: await db.order.count(),
  });

  it('401 without a key', async () => {
    expect((await post(body, null)).status).toBe(401);
    expect((await post(body, 'cmr_wrong')).status).toBe(401);
  });

  it('answers with the engine result and writes no record, event, version or order', async () => {
    const before = await counts();
    const res = await post({
      ...body,
      delivery: { countryIso2: 'DE' },
      takingOver: { countryIso2: 'DE' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const json = (await res.json()) as {
      verdict: string;
      advisory: string;
      reasons: { ruleId: string; message: string }[];
    };
    expect(json.advisory).toBe(ROUTE_ADVISORY_EN);
    expect(json.reasons.map((r) => r.ruleId)).toContain('R5');
    expect(json.reasons.every((r) => r.message.length > 0)).toBe(true);
    expect(json).not.toHaveProperty('input');
    expect(json).not.toHaveProperty('override');

    const direct = await checkRoute(
      {
        takingOver: { countryIso2: 'DE' },
        delivery: { countryIso2: 'DE' },
        transportDate: body.transportDate,
        dangerousGoods: body.dangerousGoods,
        consigneeAcceptsDigital: body.consigneeAcceptsDigital,
        source: 'order',
      },
      defaultCheckDeps(),
    );
    expect(json.verdict).toBe(direct.verdict);
    expect(await counts()).toEqual(before);
  });

  it('422 for an unknown override code, 400 for a bad date, unknown keys and missing fields', async () => {
    const before = await counts();
    const unknown = await post({ ...body, transitOverride: ['QQ'] });
    expect(unknown.status).toBe(422);
    expect(((await unknown.json()) as { error: { code: string } }).error.code).toBe(
      'UNKNOWN_COUNTRY',
    );

    for (const bad of [
      { ...body, transportDate: '2026-02-30' },
      { ...body, transportDate: '12.11.2026' },
      { ...body, extra: true },
      { ...body, takingOver: { countryIso2: 'Germany' } },
      { takingOver: body.takingOver },
    ]) {
      const res = await post(bad);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'VALIDATION_ERROR',
      );
    }
    expect(await counts()).toEqual(before);
  });
});
