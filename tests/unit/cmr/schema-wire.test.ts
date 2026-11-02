import { describe, expect, it } from 'vitest';
import { cmrFieldsSchema, emptyCmrFields } from '@/lib/cmr/schema';
import { toCmrFields, toWire, wireJsonSchema, wireSchema } from '@/lib/cmr/wire';
import { sampleWire } from './sample';

describe('cmrFieldsSchema', () => {
  it('parses the empty record; every leaf is null / 0 / absent', () => {
    const empty = emptyCmrFields();
    expect(() => cmrFieldsSchema.parse(empty)).not.toThrow();
    const walk = (n: unknown): void => {
      if (n && typeof n === 'object' && 'confidence' in n) {
        expect(n).toMatchObject({ value: null, confidence: 0, source: 'absent' });
      } else if (n && typeof n === 'object') {
        Object.entries(n).forEach(([k, v]) => k !== 'assertions' && walk(v));
      }
    };
    walk(empty);
    expect(empty.assertions).toEqual({ podAssertion: null, box24Acknowledged: false });
  });

  it('defaults assertions when they are missing', () => {
    const rest: Record<string, unknown> = { ...emptyCmrFields() };
    delete rest.assertions;
    expect(cmrFieldsSchema.parse(rest).assertions).toEqual({ podAssertion: null, box24Acknowledged: false });
  });

  it('rejects confidence outside 0..1', () => {
    const bad = emptyCmrFields();
    bad.sender.name.confidence = 1.2;
    expect(cmrFieldsSchema.safeParse(bad).success).toBe(false);
  });
});

describe('wire mapper', () => {
  it('toCmrFields output parses with cmrFieldsSchema', () => {
    expect(() => cmrFieldsSchema.parse(toCmrFields(sampleWire()))).not.toThrow();
  });

  it('keeps {v,c} confidence for key fields; plain values get 0.8 typed; nulls are absent', () => {
    const f = toCmrFields(sampleWire());
    expect(f.consignee.name).toEqual({ value: 'Wartha Hurtownia Test Sp. z o.o.', confidence: 0.93, source: 'typed' });
    expect(f.otherIndications.dsvOrderRef.confidence).toBe(0.92);
    expect(f.sender.name).toEqual({ value: 'Elbstrom Handelskontor Test GmbH', confidence: 0.8, source: 'typed' });
    expect(f.sender.address).toEqual({ value: null, confidence: 0, source: 'absent' });
  });

  it('marks signature as handwritten and stamp as stamp; document type uses its own confidence', () => {
    const f = toCmrFields(sampleWire());
    expect(f.consigneeReceipt.present).toMatchObject({ value: true, source: 'handwritten', confidence: 0.94 });
    expect(f.consigneeReceipt.stampPresent).toMatchObject({ value: true, source: 'stamp', confidence: 0.8 });
    expect(f.meta.documentType).toEqual({ value: 'cmr', confidence: 0.97, source: 'typed' });
  });

  it('a confident "no signature" keeps its confidence but is not a handwritten source', () => {
    const w = { ...sampleWire(), consigneeSignaturePresent: { v: false, c: 0.95 } };
    expect(toCmrFields(w).consigneeReceipt.present).toEqual({ value: false, confidence: 0.95, source: 'absent' });
  });

  it('goods leaves take goodsConfidence; verbatim weight text is kept', () => {
    const f = toCmrFields(sampleWire());
    expect(f.goods).toHaveLength(1);
    expect(f.goods[0]?.packages).toEqual({ value: 24, confidence: 0.9, source: 'typed' });
    expect(f.goods[0]?.grossWeightText.value).toBe('12.500 kg');
    expect(f.goods[0]?.volumeM3).toMatchObject({ value: null, source: 'absent' });
  });

  it('round trips: toWire(toCmrFields(sample)) deep-equals sample', () => {
    const sample = sampleWire();
    expect(toWire(toCmrFields(sample))).toEqual(sample);
  });

  it('an empty wire answer yields an all-absent record (never invents)', () => {
    expect(toCmrFields({})).toEqual(emptyCmrFields());
  });

  it('wireSchema accepts the sample and a partial answer, and rejects a wrong enum', () => {
    expect(wireSchema.safeParse(sampleWire()).success).toBe(true);
    expect(wireSchema.safeParse({ senderName: 'X' }).success).toBe(true);
    expect(wireSchema.safeParse({ documentType: 'invoice' }).success).toBe(false);
  });

  it('wireJsonSchema is an object schema with documentType enum [cmr, other, unknown]', () => {
    const js = wireJsonSchema() as {
      type: string;
      properties: Record<string, { enum?: string[]; anyOf?: { enum?: string[] }[] }>;
    };
    expect(js.type).toBe('object');
    const dt = js.properties.documentType;
    expect(dt).toBeDefined();
    const values = dt?.enum ?? dt?.anyOf?.find((a) => a.enum)?.enum;
    expect(values).toEqual(['cmr', 'other', 'unknown']);
  });
});
