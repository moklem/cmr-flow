import { describe, expect, it } from 'vitest';
import { applyEdits } from '@/lib/cmr/edits';
import { FIELD_REGISTRY, KEY_FIELD_PATHS, getField, keyValues, listLeaves, lookupDef } from '@/lib/cmr/fields';
import { emptyCmrFields, emptyGoodsLine, type CmrFields } from '@/lib/cmr/schema';
import { CONFIRM_THRESHOLD_DEFAULT, confidenceTone } from '@/lib/cmr/tone';
import { WIRE_FLAT_PATHS, toCmrFields } from '@/lib/cmr/wire';
import { sampleWire } from './sample';

function twoLines(): CmrFields {
  const d = toCmrFields(sampleWire());
  const second = emptyGoodsLine();
  second.packages = { value: 6, confidence: 0.7, source: 'typed' };
  second.grossWeightKg = { value: 3000, confidence: 0.6, source: 'typed' };
  d.goods.push(second);
  return d;
}

describe('FIELD_REGISTRY', () => {
  it('has an entry for every leaf produced by toCmrFields and nothing else except the totals', () => {
    const leaves = new Set(listLeaves(toCmrFields(sampleWire())).map((l) => l.registryPath));
    const registry = FIELD_REGISTRY.filter((d) => !d.virtual).map((d) => d.path);
    // the sample has one goods line, so every goods[] leaf is present
    expect(new Set(registry)).toEqual(leaves);
    expect(FIELD_REGISTRY.filter((d) => d.virtual).map((d) => d.path)).toEqual([
      'goods.packagesTotal',
      'goods.weightTotalKg',
    ]);
  });

  it('every flat wire property maps to a registered leaf', () => {
    for (const p of WIRE_FLAT_PATHS) expect(lookupDef(p), p).toBeDefined();
  });

  it('exactly the 11 SPEC §8 key fields are isKey', () => {
    const keys = FIELD_REGISTRY.filter((d) => d.isKey).map((d) => d.path);
    expect(new Set(keys)).toEqual(new Set(KEY_FIELD_PATHS));
    expect(keys).toHaveLength(11);
  });

  it('records IRU box, legacy box and article (reservations: box 8 vs 18)', () => {
    expect(lookupDef('carrierReservations.present')).toMatchObject({
      iruBox: '8',
      legacyBox: '18',
      article: '8(2), 9(2)',
    });
    expect(lookupDef('consigneeReceipt.date')).toMatchObject({ iruBox: '24', legacyBox: '24', group: 'signatures' });
    expect(lookupDef('goods[3].packages')?.path).toBe('goods[].packages');
  });

  it('labelKeys are unique and live in the fields namespace', () => {
    const keys = FIELD_REGISTRY.map((d) => d.labelKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((k) => k.startsWith('fields.'))).toBe(true);
  });
});

describe('keyValues', () => {
  it('sums packages and weight with the minimum confidence of the summed leaves', () => {
    const k = keyValues(twoLines());
    expect(k.packagesTotal).toMatchObject({ value: 30, confidence: 0.7 });
    expect(k.weightTotalKg).toMatchObject({ value: 15500, confidence: 0.6 });
  });

  it('is null with confidence 0 when no goods line has a value', () => {
    const d = emptyCmrFields();
    expect(keyValues(d).packagesTotal).toEqual({ value: null, confidence: 0, source: 'absent' });
    d.goods.push(emptyGoodsLine());
    expect(keyValues(d).weightTotalKg.value).toBeNull();
  });

  it('exposes the box 24 and reservation key fields', () => {
    const k = keyValues(toCmrFields(sampleWire()));
    expect(k.box24Signature.value).toBe(true);
    expect(k.box24Stamp.value).toBe(true);
    expect(k.box24Date.value).toBe('2026-11-01');
    expect(k.dsvOrderRef.value).toBe('DSV-RD-2026-100002');
    expect(k.carrierReservations.value).toBe(false);
  });

  it('getField reads concrete paths and the derived totals', () => {
    const d = twoLines();
    expect(getField(d, 'goods[1].packages')?.value).toBe(6);
    expect(getField(d, 'goods.packagesTotal')?.value).toBe(30);
    expect(getField(d, 'nope.path')).toBeUndefined();
  });
});

describe('applyEdits', () => {
  it('sets value, confidence 1 and source; leaves other leaves unchanged', () => {
    const d = toCmrFields(sampleWire());
    const next = applyEdits(d, [{ path: 'consignee.name', value: 'X' }], 'user');
    expect(next.consignee.name).toEqual({ value: 'X', confidence: 1, source: 'user' });
    expect(next.consignee.city).toEqual(d.consignee.city);
    expect(d.consignee.name.value).toBe('Wartha Hurtownia Test Sp. z o.o.'); // input not mutated
  });

  it('throws on an unknown path, a non-editable field and a value that does not fit', () => {
    const d = emptyCmrFields();
    expect(() => applyEdits(d, [{ path: 'consignee.nope', value: 'x' }], 'user')).toThrow(/Unknown/);
    expect(() => applyEdits(d, [{ path: 'meta.documentType', value: 'cmr' }], 'office')).toThrow(/not editable/);
    expect(() => applyEdits(d, [{ path: 'takingOver.date', value: '31.10.2026' }], 'user')).toThrow(/fit/);
    expect(() => applyEdits(d, [{ path: 'goods[0].packages', value: 1 }], 'user')).toThrow(/No such field/);
    expect(() => applyEdits(d, [{ path: 'delivery.place.countryIso2', value: 'pl' }], 'user')).toThrow(/fit/);
  });

  it('one goods line: a total edit sets that line directly', () => {
    const d = toCmrFields(sampleWire());
    const next = applyEdits(d, [{ path: 'goods.packagesTotal', value: 25 }], 'office');
    expect(next.goods[0]?.packages).toEqual({ value: 25, confidence: 1, source: 'office' });
    expect(next.goods[0]?.override).toBeUndefined();
    expect(keyValues(next).packagesTotal).toMatchObject({ value: 25, confidence: 1, source: 'office' });
  });

  it('no goods line: one is created first', () => {
    const next = applyEdits(emptyCmrFields(), [{ path: 'goods.weightTotalKg', value: 900 }], 'user');
    expect(next.goods).toHaveLength(1);
    expect(keyValues(next).weightTotalKg.value).toBe(900);
  });

  it('several goods lines: the edit becomes an override on the first line and wins over the sum', () => {
    const next = applyEdits(twoLines(), [{ path: 'goods.weightTotalKg', value: 15000 }], 'office');
    expect(next.goods[0]?.override?.weightTotalKg).toEqual({ value: 15000, confidence: 1, source: 'office' });
    expect(next.goods[1]?.grossWeightKg.value).toBe(3000); // lines untouched
    expect(keyValues(next).weightTotalKg).toMatchObject({ value: 15000, confidence: 1 });
    expect(keyValues(next).packagesTotal.value).toBe(30); // packages total is still the sum
  });

  it('editing a single goods line afterwards drops the stale override', () => {
    const withOverride = applyEdits(twoLines(), [{ path: 'goods.weightTotalKg', value: 15000 }], 'office');
    const next = applyEdits(withOverride, [{ path: 'goods[1].grossWeightKg', value: 3100 }], 'office');
    expect(next.goods[0]?.override?.weightTotalKg).toBeUndefined();
    expect(keyValues(next).weightTotalKg.value).toBe(15600);
  });
});

describe('confidenceTone', () => {
  it('office thresholds', () => {
    expect(confidenceTone(0.95, 'office')).toBe('ok');
    expect(confidenceTone(0.9, 'office')).toBe('ok');
    expect(confidenceTone(0.7, 'office')).toBe('warn');
    expect(confidenceTone(0.6, 'office')).toBe('warn');
    expect(confidenceTone(0.5, 'office')).toBe('bad');
  });

  it('confirm surface uses the threshold (default 0.85)', () => {
    expect(CONFIRM_THRESHOLD_DEFAULT).toBe(0.85);
    expect(confidenceTone(0.8, 'confirm')).toBe('warn');
    expect(confidenceTone(0.9, 'confirm')).toBe('ok');
    expect(confidenceTone(0.8, 'confirm', undefined, 0.7)).toBe('ok');
  });

  it('user and office edits are always ok', () => {
    expect(confidenceTone(0.1, 'office', 'user')).toBe('ok');
    expect(confidenceTone(0.1, 'confirm', 'office')).toBe('ok');
  });
});
