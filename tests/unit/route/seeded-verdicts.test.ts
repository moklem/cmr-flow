import { describe, expect, it } from 'vitest';
import { seedOrders, type SeedOrder } from '@/prisma/seed-data/orders';
import { loadBorderIndex } from '@/lib/route/borders';
import { memoryRouteStore } from '@/lib/route/cache';
import { checkRoute, type CheckDeps } from '@/lib/route/check';
import { fixtureProvider, loadFixtures } from '@/lib/route/fixtures';
import type { PlaceRef } from '@/lib/route/provider-types';
import { loadRulesData } from '@/lib/route/rules-data';
import type { RouteCheckResult, Verdict } from '@/lib/route/types';

// ROADMAP Phase 2 criterion 1: every seeded order gets its SPEC 19 verdict for its transport date,
// with countries taken from the RECORDED real HGV routes (fixtures/routes, plan 02-10). Only the
// fixture provider is injected, so nothing here can reach the network (D-21).

const NOW = new Date('2026-11-10T12:00:00Z');
const TODAY = '2026-11-10';

const orders = new Map(seedOrders(NOW).map((o) => [o.dsvOrderId, o]));
const fixtures = loadFixtures();

function deps(): CheckDeps {
  return {
    providers: [fixtureProvider(fixtures)],
    store: memoryRouteStore(),
    borders: loadBorderIndex(),
    // staleAfterDays pinned so the unit test never reads env (DATABASE_URL etc.).
    rules: loadRulesData({ today: TODAY, euTransitOk: true, staleAfterDays: 90, now: NOW }),
  };
}

const place = (p: SeedOrder['takingOverPlace']): PlaceRef => ({
  address: p.address,
  postcode: p.postcode,
  city: p.city,
  countryIso2: p.countryIso2,
});

async function run(id: string): Promise<{ order: SeedOrder; result: RouteCheckResult }> {
  const order = orders.get(id);
  if (!order) throw new Error(`seed order ${id} missing`);
  const result = await checkRoute(
    {
      takingOver: place(order.takingOverPlace),
      delivery: place(order.deliveryPlace),
      transportDate: order.plannedPickupDate.toISOString().slice(0, 10),
      dangerousGoods: order.dangerousGoods,
      consigneeAcceptsDigital: order.consigneeAcceptsDigital,
      source: 'order',
    },
    deps(),
  );
  return { order, result };
}

type Expected = { verdict: Verdict; rules?: string[]; flags: string[] };

const EXPECTED: Record<string, Expected> = {
  'DSV-RD-2026-100001': { verdict: 'PRINT_REQUIRED', rules: ['R1'], flags: [] },
  'DSV-RD-2026-100002': { verdict: 'DIGITAL_OK', flags: [] },
  'DSV-RD-2026-100003': { verdict: 'DIGITAL_OK', flags: ['CUSTOMS_BORDER', 'FERRY'] },
  'DSV-RD-2026-100004': { verdict: 'DIGITAL_OK', flags: ['CUSTOMS_BORDER'] },
  'DSV-RD-2026-100005': { verdict: 'PRINT_RECOMMENDED', rules: ['R7'], flags: [] },
  'DSV-RD-2026-100006': { verdict: 'PRINT_REQUIRED', rules: ['R2'], flags: ['CUSTOMS_BORDER'] },
  'DSV-RD-2026-100007': { verdict: 'DIGITAL_OK', flags: ['CUSTOMS_BORDER'] },
  'DSV-RD-2026-100008': { verdict: 'DIGITAL_OK', rules: ['R3'], flags: [] },
  'DSV-RD-2026-100009': { verdict: 'PRINT_RECOMMENDED', rules: ['R6'], flags: [] },
  'DSV-RD-2026-100010': { verdict: 'PRINT_RECOMMENDED', rules: ['R5'], flags: [] },
};

describe('seeded orders against the recorded HGV routes (SPEC 19)', () => {
  it('has a recorded fixture for every seeded place pair', () => {
    expect(fixtures.size).toBe(9);
  });

  it.each(Object.entries(EXPECTED))('%s gets the expected verdict and flags', async (id, exp) => {
    const { order, result } = await run(id);
    expect(result.verdict).toBe(exp.verdict);
    for (const rule of exp.rules ?? []) {
      expect(result.reasons.map((r) => r.ruleId)).toContain(rule);
    }
    // Flags of interest (customs border, ferry); housekeeping flags are not part of SPEC 19.
    const flags = result.flags.map((f) => f.code).filter((c) => c === 'CUSTOMS_BORDER' || c === 'FERRY');
    expect(flags.sort()).toEqual([...exp.flags].sort());

    // Routed from the recorded fixture, with distance and declared endpoint countries.
    expect(result.route.quality).toBe('routed');
    expect(result.route.provider).toBe('fixture');
    expect(result.route.distanceKm ?? 0).toBeGreaterThan(20);
    expect(result.countries.start).toBe(order.takingOverPlace.countryIso2);
    expect(result.countries.end).toBe(order.deliveryPlace.countryIso2);
    expect(JSON.stringify(result)).not.toContain('geometry');
  });

  it('names all ten seeded orders (guard against a silently shrinking seed)', () => {
    expect(Object.keys(EXPECTED)).toEqual([...orders.keys()]);
    expect(Object.keys(EXPECTED)).toHaveLength(10);
  });

  it('100008 Duisburg to Lille lists BE as transit with at least 2 km and an R3 reason for BE', async () => {
    const { result } = await run('DSV-RD-2026-100008');
    const be = result.countries.transit.find((t) => t.iso2 === 'BE');
    expect(be).toBeDefined();
    expect(be!.km ?? 0).toBeGreaterThanOrEqual(2);
    const r3 = result.reasons.find((r) => r.ruleId === 'R3');
    expect(JSON.stringify(r3?.params)).toContain('BE');
    expect(result.countries.ferry).toBe(false);
  });

  it('100003 Rotterdam to Leeds carries the ferry flag from the recorded response', async () => {
    const { result } = await run('DSV-RD-2026-100003');
    expect(result.countries.ferry).toBe(true);
    expect(result.flags.map((f) => f.code)).toContain('FERRY');
    const fx = fixtures.get('rotterdam|nl>leeds|gb');
    expect(fx?.ferry).toBe(true);
    expect(fx?.ferryKm ?? 0).toBeGreaterThan(0);
  });

  it('100006 (2026-10-30) and 100007 (2026-11-16) differ only by the Serbia entry-into-force date', async () => {
    const a = await run('DSV-RD-2026-100006');
    const b = await run('DSV-RD-2026-100007');
    expect(a.result.transportDate).toBe('2026-10-30');
    expect(b.result.transportDate).toBe('2026-11-16');
    expect(a.result.verdict).toBe('PRINT_REQUIRED');
    expect(b.result.verdict).toBe('DIGITAL_OK');
    expect(a.result.countries.transit.map((t) => t.iso2)).toEqual(b.result.countries.transit.map((t) => t.iso2));
  });

  it('a pair without a recorded fixture degrades to countries_only (control case)', async () => {
    const result = await checkRoute(
      {
        takingOver: { city: 'Nowhere Town', countryIso2: 'DE' },
        delivery: { city: 'Elsewhere', countryIso2: 'FR' },
        transportDate: TODAY,
        dangerousGoods: false,
        consigneeAcceptsDigital: true,
        source: 'order',
      },
      deps(),
    );
    expect(result.route.quality).toBe('countries_only');
    expect(result.route.provider).toBe('none');
    expect(result.route.distanceKm).toBeNull();
  });
});
