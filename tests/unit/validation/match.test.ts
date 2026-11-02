import { describe, expect, it } from 'vitest';
import {
  MATCH_GAP,
  MATCH_MIN,
  SUGGEST_MIN,
  WINDOW_DAYS,
  matchOrder,
  toOrderLike,
  trigramSimilarity,
  type MatchInput,
  type OrderLike,
} from '@/lib/validation/match';

const CAPTURE = new Date('2026-11-02T09:00:00.000Z');
const day = (n: number) => new Date(CAPTURE.getTime() + n * 86_400_000);

function order(over: Partial<OrderLike> & { id: string }): OrderLike {
  return {
    dsvOrderId: `DSV-RD-2026-${over.id}`,
    plannedPickupDate: day(-2),
    consigneeName: 'Wartha Hurtownia Test Sp. z o.o.',
    senderName: 'Elbstrom Handelskontor Test GmbH',
    deliveryCity: 'Poznań',
    deliveryPostcode: '61-001',
    tractorPlate: 'HH-TS 1002',
    trailerPlate: 'HH-TR 2002',
    packagesTotal: 24,
    weightTotalKg: 12500,
    ...over,
  };
}

const full: MatchInput = {
  dsvOrderRef: null,
  consigneeName: 'Wartha Hurtownia Test Sp. z o.o.',
  senderName: 'Elbstrom Handelskontor Test GmbH',
  deliveryCity: 'Poznan',
  deliveryPostcode: '61 001',
  plates: ['HHTS1002'],
  packagesTotal: 24,
  weightTotalKg: 12500,
};

describe('constants (FR-B-14)', () => {
  it('match the SPEC thresholds', () => {
    expect(MATCH_MIN).toBe(0.8);
    expect(MATCH_GAP).toBe(0.15);
    expect(SUGGEST_MIN).toBe(0.5);
    expect(WINDOW_DAYS).toBe(10);
  });
});

describe('trigramSimilarity', () => {
  it('a one-letter typo stays above 0.7', () => {
    expect(trigramSimilarity('Warta Retail Logistics', 'Warta Retail Logistcs')).toBeGreaterThan(0.7);
  });
  it('identical strings give 1, case and diacritics do not matter', () => {
    expect(trigramSimilarity('Poznań', 'Poznań')).toBe(1);
    expect(trigramSimilarity('Poznań', 'poznan')).toBe(1);
    expect(trigramSimilarity('Łódź Hub', 'Lodz hub')).toBe(1);
  });
  it('empty or null gives 0', () => {
    expect(trigramSimilarity('', 'abc')).toBe(0);
    expect(trigramSimilarity(null, 'abc')).toBe(0);
    expect(trigramSimilarity('  ', '--')).toBe(0);
  });
  it('unrelated names score low', () => {
    expect(trigramSimilarity('Quellbach Haushaltswaren', 'Limmat Instrumente')).toBeLessThan(0.2);
  });
});

describe('matchOrder', () => {
  const a = order({ id: '100001' });

  it('exact printed reference, case and spacing insensitive -> MATCHED 1.0', () => {
    const r = matchOrder({ ...full, dsvOrderRef: 'dsv-rd-2026-100001 ' }, [a], { captureDate: CAPTURE });
    expect(r).toMatchObject({ status: 'MATCHED', score: 1, exactRef: true, orderId: '100001' });
    const r2 = matchOrder({ ...full, dsvOrderRef: 'DSV RD 2026 100001' }, [a], { captureDate: CAPTURE });
    expect(r2.exactRef).toBe(true);
  });

  it('an exact reference matches even outside the date window', () => {
    const old = order({ id: '100001', plannedPickupDate: day(-60) });
    const r = matchOrder({ ...full, dsvOrderRef: 'DSV-RD-2026-100001' }, [old], { captureDate: CAPTURE });
    expect(r.status).toBe('MATCHED');
    expect(r.exactRef).toBe(true);
  });

  it('the reference is cut out of surrounding text with the pattern', () => {
    const r = matchOrder({ ...full, dsvOrderRef: 'Ref: DSV-RD-2026-100001 (urgent)' }, [a], {
      captureDate: CAPTURE,
      refPattern: /DSV-RD-\d{4}-\d{6}/i,
    });
    expect(r.exactRef).toBe(true);
  });

  it('no reference, everything agrees with one order -> MATCHED by score, not exact', () => {
    const r = matchOrder(full, [a, order({ id: '100009', consigneeName: 'Other Co', deliveryCity: 'Lyon', deliveryPostcode: '69007', tractorPlate: 'X-1', trailerPlate: 'X-2', senderName: 'Else', packagesTotal: 1, weightTotalKg: 1 })], {
      captureDate: CAPTURE,
    });
    expect(r.status).toBe('MATCHED');
    expect(r.exactRef).toBe(false);
    expect(r.score).toBeGreaterThanOrEqual(0.8);
    expect(r.orderId).toBe('100001');
  });

  it('two orders with equal parties -> gap below 0.15 -> SUGGESTED with sorted candidates', () => {
    const b = order({ id: '100002' });
    const r = matchOrder(full, [a, b], { captureDate: CAPTURE });
    expect(r.status).toBe('SUGGESTED');
    expect(r.orderId).toBeNull();
    expect(r.candidates.map((c) => c.orderId).sort()).toEqual(['100001', '100002']);
    expect(r.candidates[0]!.score).toBeGreaterThanOrEqual(r.candidates[1]!.score);
  });

  it('stores at most three candidates', () => {
    const many = ['100001', '100002', '100003', '100004'].map((id) => order({ id }));
    const r = matchOrder(full, many, { captureDate: CAPTURE });
    expect(r.candidates).toHaveLength(3);
  });

  it('fuzzy consignee and matching city only -> SUGGESTED in [0.5, 0.8)', () => {
    const r = matchOrder(
      { ...full, consigneeName: 'Warta Hurtownie Sp. z o.o.', plates: [] },
      [a],
      { captureDate: CAPTURE },
    );
    expect(r.status).toBe('SUGGESTED');
    expect(r.score).toBeGreaterThanOrEqual(0.5);
    expect(r.score).toBeLessThan(0.8);
    expect(r.candidates).toHaveLength(1);
  });

  it('nothing similar -> UNMATCHED with no candidates', () => {
    const r = matchOrder(
      { dsvOrderRef: null, consigneeName: 'Quellbach Haushaltswaren GmbH', senderName: 'Nobody AG', deliveryCity: 'Bremen', deliveryPostcode: '28217', plates: [], packagesTotal: 5, weightTotalKg: 1800 },
      [a],
      { captureDate: CAPTURE },
    );
    expect(r.status).toBe('UNMATCHED');
    expect(r.orderId).toBeNull();
    expect(r.candidates).toEqual([]);
  });

  it('orders outside +-10 days are not candidates', () => {
    const far = order({ id: '100003', plannedPickupDate: day(-11) });
    expect(matchOrder(full, [far], { captureDate: CAPTURE }).status).toBe('UNMATCHED');
    const edge = order({ id: '100004', plannedPickupDate: day(-10) });
    expect(matchOrder(full, [edge], { captureDate: CAPTURE }).status).toBe('MATCHED');
    const future = order({ id: '100005', plannedPickupDate: day(10) });
    expect(matchOrder(full, [future], { captureDate: CAPTURE }).status).toBe('MATCHED');
  });

  it('is deterministic', () => {
    const orders = [order({ id: '100002' }), a];
    expect(matchOrder(full, orders, { captureDate: CAPTURE })).toEqual(matchOrder(full, [...orders].reverse(), { captureDate: CAPTURE }));
  });
});

describe('toOrderLike', () => {
  it('sums goods and reads the parties', () => {
    const o = toOrderLike({
      id: 'x',
      dsvOrderId: 'DSV-RD-2026-000001',
      plannedPickupDate: day(0),
      consignee: { name: 'C', city: 'Z' },
      sender: { name: 'S' },
      deliveryPlace: { city: 'Poznań', postcode: '61-001' },
      tractorPlate: 'A',
      trailerPlate: null,
      goods: [
        { packages: 2, grossWeightKg: 100 },
        { packages: 3, grossWeightKg: 50.5 },
      ],
    });
    expect(o).toMatchObject({ consigneeName: 'C', senderName: 'S', deliveryCity: 'Poznań', deliveryPostcode: '61-001', packagesTotal: 5, weightTotalKg: 150.5 });
  });
});
