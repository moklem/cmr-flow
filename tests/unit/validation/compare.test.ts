import { describe, expect, it } from 'vitest';
import { listLeaves } from '@/lib/cmr/fields';
import { emptyCmrFields, emptyGoodsLine, type CmrFields } from '@/lib/cmr/schema';
import { calibrateConfidence } from '@/lib/validation/calibrate';
import { compareWithOrder } from '@/lib/validation/compare';
import type { OrderLike } from '@/lib/validation/match';

const order: OrderLike = {
  id: 'o1',
  dsvOrderId: 'DSV-RD-2026-100002',
  plannedPickupDate: new Date('2026-10-31T10:00:00Z'),
  consigneeName: 'Wartha Hurtownia Test Sp. z o.o.',
  senderName: 'Elbstrom Handelskontor Test GmbH',
  deliveryCity: 'Poznań',
  deliveryPostcode: '61-001',
  tractorPlate: 'HH-TS 1002',
  trailerPlate: 'HH-TR 2002',
  packagesTotal: 14,
  weightTotalKg: 12500,
};

const f = <T>(value: T, confidence = 0.95) => ({ value, confidence, source: 'typed' as const });

function doc(over: { name?: string; city?: string; packages?: number; kg?: number } = {}): CmrFields {
  const d = emptyCmrFields();
  d.consignee.name = f(over.name ?? order.consigneeName);
  d.delivery.place.city = f(over.city ?? 'Poznan');
  const line = emptyGoodsLine();
  line.packages = f(over.packages ?? 14);
  line.grossWeightKg = f(over.kg ?? 12500);
  d.goods.push(line);
  return d;
}

import { keyValues } from '@/lib/cmr/fields';
const compare = (d: CmrFields) => compareWithOrder(keyValues(d), order);

describe('compareWithOrder (FR-B-15)', () => {
  it('a matching document gives no issues (city compared without diacritics)', () => {
    expect(compare(doc())).toEqual([]);
  });

  it('packages 13 vs 14 -> DATA_MISMATCH on goods.packagesTotal', () => {
    expect(compare(doc({ packages: 13 }))).toEqual([
      expect.objectContaining({ code: 'DATA_MISMATCH', path: 'goods.packagesTotal' }),
    ]);
  });

  it('weight 12,600 vs 12,500 (0.8 %) is fine; 13,500 (8 %) is a mismatch', () => {
    expect(compare(doc({ kg: 12600 }))).toEqual([]);
    expect(compare(doc({ kg: 13500 }))).toEqual([
      expect.objectContaining({ code: 'DATA_MISMATCH', path: 'goods.weightTotalKg' }),
    ]);
  });

  it('consignee similarity below 0.8 -> mismatch; a small typo is tolerated', () => {
    expect(compare(doc({ name: 'Quellbach Haushaltswaren Test GmbH' })).map((i) => i.path)).toEqual(['consignee.name']);
    expect(compare(doc({ name: 'Wartha Hurtownia Test Sp z o o' }))).toEqual([]);
  });

  it('a different delivery city -> mismatch', () => {
    expect(compare(doc({ city: 'Berlin' })).map((i) => i.path)).toEqual(['delivery.place.city']);
  });

  it('a missing value is not a mismatch', () => {
    expect(compare(emptyCmrFields())).toEqual([]);
  });
});

describe('calibrateConfidence', () => {
  it('caps fields with a compare issue at 0.5 and rule issues at 0.3', () => {
    const d = doc({ packages: 13 });
    const out = calibrateConfidence(
      d,
      [{ path: 'delivery.place.city', code: 'X', message: 'x' }],
      [{ path: 'goods.packagesTotal', code: 'DATA_MISMATCH', message: 'm' }],
    );
    expect(out.goods[0]!.packages.confidence).toBe(0.5);
    expect(out.delivery.place.city.confidence).toBe(0.3);
    expect(out.consignee.name.confidence).toBe(0.95);
    // input untouched
    expect(d.goods[0]!.packages.confidence).toBe(0.95);
  });

  it('a re-parsed weight is not a doubt', () => {
    const out = calibrateConfidence(doc(), [{ path: 'goods[0].grossWeightKg', code: 'WEIGHT_REPARSED', message: 'r' }], []);
    expect(out.goods[0]!.grossWeightKg.confidence).toBe(0.95);
  });

  it('never raises a confidence: a partial version with every leaf at 0.5 stays <= 0.5 (D-04)', () => {
    const d = doc({ packages: 13 });
    for (const { field } of listLeaves(d)) field.confidence = 0.5;
    const out = calibrateConfidence(
      d,
      [{ path: 'consignee.name', code: 'X', message: 'x' }],
      [{ path: 'goods.packagesTotal', code: 'DATA_MISMATCH', message: 'm' }],
    );
    for (const { path, field } of listLeaves(out)) expect(field.confidence, path).toBeLessThanOrEqual(0.5);
  });

  it('a human-confirmed value keeps its confidence', () => {
    const d = doc({ packages: 13 });
    d.goods[0]!.packages = { value: 13, confidence: 1, source: 'user' };
    const out = calibrateConfidence(d, [], [{ path: 'goods.packagesTotal', code: 'DATA_MISMATCH', message: 'm' }]);
    expect(out.goods[0]!.packages.confidence).toBe(1);
  });
});
