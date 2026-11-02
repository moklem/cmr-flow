import { describe, expect, it } from 'vitest';
import { versionDiff } from '@/lib/cmr/diff';
import { applyEdits } from '@/lib/cmr/edits';
import { emptyGoodsLine, type CmrFields } from '@/lib/cmr/schema';
import { toCmrFields } from '@/lib/cmr/wire';
import { sampleWire } from './sample';

const base = (): CmrFields => toCmrFields(sampleWire());

describe('versionDiff', () => {
  it('identical data gives no entries', () => {
    expect(versionDiff(base(), base())).toEqual([]);
  });

  it('reports a changed value with before, after and both sources', () => {
    const prev = base();
    const next = applyEdits(prev, [{ path: 'consignee.name', value: 'Warta Retail Logistics Test Sp. z o.o.' }], 'office');
    const diff = versionDiff(prev, next);
    expect(diff).toHaveLength(1);
    expect(diff[0]).toMatchObject({
      kind: 'value',
      path: 'consignee.name',
      before: 'Wartha Hurtownia Test Sp. z o.o.',
      after: 'Warta Retail Logistics Test Sp. z o.o.',
      beforeSource: 'typed',
      afterSource: 'office',
      afterConfidence: 1,
    });
  });

  it('lists a confidence-only change as kind confidence', () => {
    const prev = base();
    const next = structuredClone(prev);
    next.consignee.city = { ...next.consignee.city, confidence: 0.4 };
    const diff = versionDiff(prev, next);
    expect(diff).toEqual([
      expect.objectContaining({ kind: 'confidence', path: 'consignee.city', beforeConfidence: expect.any(Number), afterConfidence: 0.4 }),
    ]);
    expect(diff[0]!.before).toEqual(diff[0]!.after);
  });

  it('a source-only change (same value typed by the office) is a confidence entry', () => {
    const prev = base();
    const same = prev.consignee.city.value;
    const next = applyEdits(prev, [{ path: 'consignee.city', value: same }], 'office');
    const diff = versionDiff(prev, next);
    expect(diff).toHaveLength(1);
    expect(diff[0]).toMatchObject({ kind: 'confidence', path: 'consignee.city', afterSource: 'office' });
  });

  it('reports goods line changes with indexed paths', () => {
    const prev = base();
    const next = applyEdits(prev, [{ path: 'goods[0].packages', value: 25 }], 'office');
    const diff = versionDiff(prev, next);
    expect(diff.map((d) => [d.kind, d.path, d.before, d.after])).toEqual([['value', 'goods[0].packages', 24, 25]]);
  });

  it('a goods line added later is compared with an absent leaf', () => {
    const prev = base();
    const next = structuredClone(prev);
    const line = emptyGoodsLine();
    line.packages = { value: 3, confidence: 1, source: 'office' };
    next.goods.push(line);
    const diff = versionDiff(prev, next);
    expect(diff).toEqual([
      expect.objectContaining({ kind: 'value', path: 'goods[1].packages', before: null, after: 3, beforeSource: 'absent', afterSource: 'office' }),
    ]);
  });

  it('a total typed over several goods lines shows up as goods.packagesTotal', () => {
    const prev = base();
    prev.goods.push(emptyGoodsLine());
    const next = applyEdits(prev, [{ path: 'goods.packagesTotal', value: 30 }], 'office');
    const diff = versionDiff(prev, next);
    expect(diff.map((d) => [d.kind, d.path, d.before, d.after])).toEqual([['value', 'goods.packagesTotal', null, 30]]);
  });

  it('compares list values by content', () => {
    const prev = base();
    const same = structuredClone(prev);
    expect(versionDiff(prev, same)).toEqual([]);
    const next = structuredClone(prev);
    next.documentsHandedOver = { value: ['delivery note', 'invoice'], confidence: 1, source: 'office' };
    expect(versionDiff(prev, next).map((d) => d.path)).toEqual(['documentsHandedOver']);
  });

  it('is pure: the inputs are not modified', () => {
    const prev = base();
    const next = applyEdits(prev, [{ path: 'goods[0].packages', value: 25 }], 'office');
    const before = JSON.stringify([prev, next]);
    versionDiff(prev, next);
    expect(JSON.stringify([prev, next])).toBe(before);
  });
});
