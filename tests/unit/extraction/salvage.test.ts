import { describe, expect, it } from 'vitest';
import { listLeaves } from '@/lib/cmr/fields';
import { emptyGoodsLine } from '@/lib/cmr/schema';
import { toCmrFields } from '@/lib/cmr/wire';
import { PARTIAL_CONFIDENCE_CAP, capConfidences } from '@/lib/extraction/salvage';
import { sampleWire } from '../cmr/sample';

describe('capConfidences', () => {
  const data = toCmrFields(sampleWire());

  it('caps a high confidence and leaves a lower one alone', () => {
    const capped = capConfidences(data, 0.5);
    expect(data.consignee.name.confidence).toBe(0.93);
    expect(capped.consignee.name.confidence).toBe(0.5);
    // a leaf that was already 0.2 stays 0.2
    const low = structuredClone(data);
    low.consignee.name.confidence = 0.2;
    expect(capConfidences(low, 0.5).consignee.name.confidence).toBe(0.2);
  });

  it('keeps values and sources unchanged', () => {
    const capped = capConfidences(data, 0.5);
    const before = listLeaves(data);
    const after = listLeaves(capped);
    expect(after.map((l) => l.path)).toEqual(before.map((l) => l.path));
    expect(after.map((l) => l.field.value)).toEqual(before.map((l) => l.field.value));
    expect(after.map((l) => l.field.source)).toEqual(before.map((l) => l.field.source));
  });

  it('caps nested and array leaves (goods lines)', () => {
    const d = structuredClone(data);
    const extra = emptyGoodsLine();
    extra.packages = { value: 3, confidence: 0.99, source: 'typed' };
    d.goods.push(extra);
    const capped = capConfidences(d, 0.5);
    for (const l of listLeaves(capped)) expect(l.field.confidence).toBeLessThanOrEqual(0.5);
    expect(capped.goods[1]?.packages.confidence).toBe(0.5);
    expect(capped.goods[0]?.packages.confidence).toBeLessThanOrEqual(0.5);
  });

  it('does not mutate its input', () => {
    const copy = structuredClone(data);
    capConfidences(data, 0.5);
    expect(data).toEqual(copy);
  });

  it('exposes the D-04 cap', () => {
    expect(PARTIAL_CONFIDENCE_CAP).toBe(0.5);
  });
});
