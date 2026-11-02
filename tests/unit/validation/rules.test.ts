import { describe, expect, it } from 'vitest';
import { emptyCmrFields, emptyGoodsLine, type CmrFields } from '@/lib/cmr/schema';
import { MAX_WEIGHT_KG, PLATE_PATTERN, validateFields } from '@/lib/validation/rules';
import { FLAG_SEVERITY } from '@/lib/validation/types';

const NOW = new Date('2026-11-02T12:00:00.000Z');
const CAPTURE = new Date('2026-11-02T09:00:00.000Z');
const ISO = new Set(['DE', 'PL', 'NL', 'BE', 'FR']);
const opts = { now: NOW, captureDate: CAPTURE, isoCountries: ISO };

const f = <T>(value: T, confidence = 0.9) => ({ value, confidence, source: 'typed' as const });

function withDate(path: 'takingOver' | 'receipt', date: string): CmrFields {
  const d = emptyCmrFields();
  if (path === 'takingOver') d.takingOver.date = f(date);
  else d.consigneeReceipt.date = f(date);
  return d;
}

function daysFromCapture(n: number): string {
  return new Date(CAPTURE.getTime() + n * 86_400_000).toISOString().slice(0, 10);
}

describe('date plausibility', () => {
  it('130 days before capture -> DATE_IMPLAUSIBLE, confidence capped at 0.3', () => {
    const { data, issues } = validateFields(withDate('takingOver', daysFromCapture(-130)), opts);
    expect(issues).toEqual([expect.objectContaining({ path: 'takingOver.date', code: 'DATE_IMPLAUSIBLE' })]);
    expect(data.takingOver.date.confidence).toBe(0.3);
  });

  it('8 days after capture -> issue; 7 days after and 120 days before are fine', () => {
    expect(validateFields(withDate('takingOver', daysFromCapture(8)), opts).issues).toHaveLength(1);
    expect(validateFields(withDate('takingOver', daysFromCapture(7)), opts).issues).toHaveLength(0);
    expect(validateFields(withDate('takingOver', daysFromCapture(-120)), opts).issues).toHaveLength(0);
    expect(validateFields(withDate('takingOver', daysFromCapture(-121)), opts).issues).toHaveLength(1);
  });

  it('5 days before capture -> no issue and confidence untouched', () => {
    const { data, issues } = validateFields(withDate('takingOver', daysFromCapture(-5)), opts);
    expect(issues).toEqual([]);
    expect(data.takingOver.date.confidence).toBe(0.9);
  });

  it('a calendar-invalid date -> DATE_INVALID', () => {
    const { issues } = validateFields(withDate('takingOver', '2026-02-31'), opts);
    expect(issues.map((i) => i.code)).toEqual(['DATE_INVALID']);
  });

  it('receipt before taking over -> RECEIPT_BEFORE_PICKUP on consigneeReceipt.date', () => {
    const d = emptyCmrFields();
    d.takingOver.date = f(daysFromCapture(-1));
    d.consigneeReceipt.date = f(daysFromCapture(-3));
    const { data, issues } = validateFields(d, opts);
    expect(issues).toEqual([expect.objectContaining({ path: 'consigneeReceipt.date', code: 'RECEIPT_BEFORE_PICKUP' })]);
    expect(data.consigneeReceipt.date.confidence).toBe(0.3);
    expect(data.takingOver.date.confidence).toBe(0.9);
  });

  it('receipt on or after taking over is fine', () => {
    const d = emptyCmrFields();
    d.takingOver.date = f(daysFromCapture(-2));
    d.consigneeReceipt.date = f(daysFromCapture(-2));
    expect(validateFields(d, opts).issues).toEqual([]);
  });

  it('uses the injected clock, not the system clock (same input, other capture date)', () => {
    const d = withDate('takingOver', '2026-10-31');
    expect(validateFields(d, opts).issues).toEqual([]);
    const later = { ...opts, captureDate: new Date('2027-06-01T00:00:00Z') };
    expect(validateFields(d, later).issues).toHaveLength(1);
  });
});

describe('goods rules', () => {
  function withGoods(over: { kg?: number | null; text?: string | null; pk?: number | null }): CmrFields {
    const d = emptyCmrFields();
    const g = emptyGoodsLine();
    if (over.kg !== undefined) g.grossWeightKg = f(over.kg);
    if (over.text !== undefined) g.grossWeightText = f(over.text);
    if (over.pk !== undefined) g.packages = f(over.pk);
    d.goods.push(g);
    return d;
  }

  it.each([0, 45000, -5, MAX_WEIGHT_KG])('weight %s -> WEIGHT_IMPLAUSIBLE', (kg) => {
    const { data, issues } = validateFields(withGoods({ kg }), opts);
    expect(issues.map((i) => i.code)).toEqual(['WEIGHT_IMPLAUSIBLE']);
    expect(data.goods[0]?.grossWeightKg.confidence).toBe(0.3);
  });

  it('a normal weight passes', () => {
    expect(validateFields(withGoods({ kg: 12500 }), opts).issues).toEqual([]);
  });

  it.each([2.5, -1, 0])('packages %s -> PACKAGES_INVALID', (pk) => {
    const { issues } = validateFields(withGoods({ pk }), opts);
    expect(issues).toEqual([expect.objectContaining({ path: 'goods[0].packages', code: 'PACKAGES_INVALID' })]);
  });

  it('weight leaf: text "1.250,5" with kg 12505 is corrected to 1250.5 (WEIGHT_REPARSED)', () => {
    const { data, issues } = validateFields(withGoods({ kg: 12505, text: '1.250,5' }), opts);
    expect(issues).toEqual([expect.objectContaining({ path: 'goods[0].grossWeightKg', code: 'WEIGHT_REPARSED' })]);
    expect(data.goods[0]?.grossWeightKg.value).toBe(1250.5);
  });

  it('matching text and number -> no issue; unparseable text -> value left alone', () => {
    expect(validateFields(withGoods({ kg: 12500, text: '12.500 kg' }), opts).issues).toEqual([]);
    const { data, issues } = validateFields(withGoods({ kg: 800, text: 'n/a' }), opts);
    expect(issues).toEqual([]);
    expect(data.goods[0]?.grossWeightKg.value).toBe(800);
  });

  it('never sets a null weight from the text', () => {
    const { data, issues } = validateFields(withGoods({ kg: null, text: '1.250,5' }), opts);
    expect(issues).toEqual([]);
    expect(data.goods[0]?.grossWeightKg.value).toBeNull();
  });
});

describe('countries and plates', () => {
  it('country "XX" -> COUNTRY_INVALID; valid codes pass', () => {
    const d = emptyCmrFields();
    d.delivery.place.countryIso2 = f('XX');
    d.sender.countryIso2 = f('DE');
    const { data, issues } = validateFields(d, opts);
    expect(issues).toEqual([expect.objectContaining({ path: 'delivery.place.countryIso2', code: 'COUNTRY_INVALID' })]);
    expect(data.delivery.place.countryIso2.confidence).toBe(0.3);
    expect(data.sender.countryIso2.confidence).toBe(0.9);
  });

  it('without an injected set only the shape is checked', () => {
    const d = emptyCmrFields();
    d.sender.countryIso2 = f('XX');
    d.consignee.countryIso2 = f('Germany');
    const { issues } = validateFields(d, { now: NOW, captureDate: CAPTURE });
    expect(issues.map((i) => i.path)).toEqual(['consignee.countryIso2']);
  });

  it('plate "ab#12" -> PLATE_INVALID; "HH-TS 1002" is valid', () => {
    const d = emptyCmrFields();
    d.otherIndications.tractorPlate = f('ab#12');
    d.otherIndications.trailerPlate = f('HH-TS 1002');
    const { issues } = validateFields(d, opts);
    expect(issues).toEqual([expect.objectContaining({ path: 'otherIndications.tractorPlate', code: 'PLATE_INVALID' })]);
    expect(PLATE_PATTERN.test('HH-TS 1002')).toBe(true);
  });
});

describe('principles', () => {
  it('never sets a value that was null, never mutates the input', () => {
    const d = emptyCmrFields();
    d.goods.push(emptyGoodsLine());
    const before = JSON.stringify(d);
    const { data, issues } = validateFields(d, opts);
    expect(JSON.stringify(d)).toBe(before);
    expect(JSON.stringify(data)).toBe(before);
    expect(issues).toEqual([]);
  });

  it('a human-typed value keeps its confidence but the issue is still reported', () => {
    const d = emptyCmrFields();
    d.takingOver.date = { value: daysFromCapture(-200), confidence: 1, source: 'user' };
    const { data, issues } = validateFields(d, opts);
    expect(issues).toHaveLength(1);
    expect(data.takingOver.date.confidence).toBe(1);
  });
});

describe('flag severities', () => {
  it('pins the severities that drive review', () => {
    expect(FLAG_SEVERITY.DUPLICATE_SUSPECTED).toBe('warn');
    expect(FLAG_SEVERITY.NOT_A_CMR).toBe('block');
    expect(FLAG_SEVERITY.POD_INCOMPLETE).toBe('block');
    expect(FLAG_SEVERITY.POD_SIGNATURE_DISPUTED).toBe('warn');
    expect(FLAG_SEVERITY.EXTRACTION_PARTIAL).toBe('warn');
    expect(FLAG_SEVERITY.QUALITY_OVERRIDE).toBe('info');
  });
});

describe('re-parse and human edits', () => {
  it('a weight edited by a user or the office is not replaced by the printed text', () => {
    for (const source of ['user', 'office'] as const) {
      const d = emptyCmrFields();
      const line = emptyGoodsLine();
      line.grossWeightKg = { value: 6400, confidence: 1, source };
      line.grossWeightText = f('1.800 kg');
      d.goods.push(line);
      const { data, issues } = validateFields(d, opts);
      expect(data.goods[0]!.grossWeightKg.value).toBe(6400);
      expect(issues).toEqual([]);
    }
  });
});
