import { describe, expect, it } from 'vitest';
import { emptyCmrFields, emptyGoodsLine, type CmrFields } from '@/lib/cmr/schema';
import { evaluate, type EvaluateInput } from '@/lib/validation/evaluate';
import { FLAG_SEVERITY } from '@/lib/validation/types';

type Source = 'typed' | 'user' | 'office' | 'handwritten';
const f = <T>(value: T, confidence = 0.95, source: Source = 'typed') => ({
  value,
  confidence,
  source,
});

function cleanData(): CmrFields {
  const d = emptyCmrFields();
  d.otherIndications.dsvOrderRef = f('DSV-RD-2026-100002', 0.93);
  d.consignee.name = f('Wartha Hurtownia Test Sp. z o.o.', 0.95);
  d.delivery.place.city = f('Poznań', 0.95);
  d.delivery.place.countryIso2 = f('PL', 0.96);
  const line = emptyGoodsLine();
  line.packages = f(24, 0.92);
  line.grossWeightKg = f(12500, 0.92);
  d.goods.push(line);
  d.consigneeReceipt.present = f(true, 0.9, 'handwritten');
  d.consigneeReceipt.stampPresent = f(true, 0.88, 'handwritten'); // below 0.9 on purpose: exempt, the signature is the evidence
  d.consigneeReceipt.date = f('2026-11-01', 0.9, 'handwritten');
  d.carrierReservations.present = f(false, 0.9);
  d.consigneeReceipt.reservationsPresent = f(false, 0.9);
  d.meta.documentType = f('cmr' as const, 0.97);
  return d;
}

const CONFIG = { confirmThreshold: 0.85 };

function base(over: Partial<EvaluateInput> = {}): EvaluateInput {
  return {
    data: cleanData(),
    ruleIssues: [],
    compareIssues: [],
    match: { status: 'MATCHED', exactRef: true, orderId: 'o1' },
    moment: 'DELIVERY_POD',
    parseStatus: 'ok',
    documentType: 'cmr',
    duplicateOf: null,
    qualityOverrides: [],
    userConfirmedPaths: [],
    config: CONFIG,
    ...over,
  };
}

function unsigned(): CmrFields {
  const d = cleanData();
  d.consigneeReceipt.present = f(false, 0.9);
  d.consigneeReceipt.stampPresent = f(false, 0.9);
  return d;
}

const codes = (r: ReturnType<typeof evaluate>) => r.flags.map((x) => x.code);

type Row = {
  name: string;
  input: EvaluateInput;
  flags: string[];
};

const rows: Row[] = [
  { name: 'clean delivery POD: no flag at all', input: base(), flags: [] },
  {
    name: 'a scored-only match (no exact ref) raises no flag of its own',
    input: base({ match: { status: 'MATCHED', exactRef: false, orderId: 'o1' } }),
    flags: [],
  },
  {
    name: 'box 24 signature and stamp both false -> POD_INCOMPLETE without any input from the phone',
    input: base({ data: unsigned() }),
    flags: ['POD_INCOMPLETE'],
  },
  {
    name: 'delivery reservations -> RESERVATIONS_DELIVERY',
    input: base({
      data: (() => {
        const d = cleanData();
        d.consigneeReceipt.reservationsPresent = f(true, 0.9);
        return d;
      })(),
    }),
    flags: ['RESERVATIONS_DELIVERY'],
  },
  {
    name: 'carrier reservations -> RESERVATIONS_LOADING',
    input: base({
      data: (() => {
        const d = cleanData();
        d.carrierReservations.present = f(true, 0.9);
        return d;
      })(),
    }),
    flags: ['RESERVATIONS_LOADING'],
  },
  {
    name: 'compare issue -> DATA_MISMATCH',
    input: base({ compareIssues: [{ path: 'goods.packagesTotal', code: 'DATA_MISMATCH', message: 'Packages 23 differ' }] }),
    flags: ['DATA_MISMATCH'],
  },
  {
    name: "documentType 'other' -> NOT_A_CMR only (no noise flags)",
    input: base({ documentType: 'other', data: emptyCmrFields(), match: { status: 'UNMATCHED', exactRef: false, orderId: null } }),
    flags: ['NOT_A_CMR'],
  },
  {
    name: 'UNMATCHED -> ORDER_UNMATCHED',
    input: base({ match: { status: 'UNMATCHED', exactRef: false, orderId: null } }),
    flags: ['ORDER_UNMATCHED'],
  },
  {
    name: 'SUGGESTED -> ORDER_SUGGESTED',
    input: base({ match: { status: 'SUGGESTED', exactRef: false, orderId: null } }),
    flags: ['ORDER_SUGGESTED'],
  },
  {
    name: 'duplicate -> DUPLICATE_SUSPECTED',
    input: base({ duplicateOf: 'CMR-ABCD-EFGH' }),
    flags: ['DUPLICATE_SUSPECTED'],
  },
  {
    name: 'partial extraction -> EXTRACTION_PARTIAL even if everything else is clean (D-04)',
    input: base({ parseStatus: 'partial' }),
    flags: ['EXTRACTION_PARTIAL'],
  },
  {
    name: 'quality override -> QUALITY_OVERRIDE (info)',
    input: base({ qualityOverrides: [{ page: 1, reason: 'blurry' }] }),
    flags: ['QUALITY_OVERRIDE'],
  },
  {
    name: 'pickup moment with no box-24 data -> no POD_INCOMPLETE',
    input: base({
      moment: 'PICKUP',
      data: (() => {
        const d = unsigned();
        d.consigneeReceipt.date = f(null, 0);
        return d;
      })(),
    }),
    flags: [],
  },
  {
    name: 'documentType unknown -> LOW_CONFIDENCE',
    input: base({ documentType: 'unknown' }),
    flags: ['LOW_CONFIDENCE'],
  },
];

describe('evaluate: one row per scenario', () => {
  it.each(rows)('$name', ({ input, flags }) => {
    const r = evaluate(input);
    expect(codes(r).sort()).toEqual([...flags].sort());
  });
});

describe('box-24 evidence comes from the document only (FR-B-19, SPEC 24.4)', () => {
  it('a delivery POD without signature or stamp carries the blocking POD_INCOMPLETE, no phone input needed', () => {
    const r = evaluate(base({ data: unsigned() }));
    expect(r.flags).toHaveLength(1);
    expect(r.flags[0]).toMatchObject({ code: 'POD_INCOMPLETE', severity: 'block', field: 'consigneeReceipt.present' });
  });

  it('the result carries flags only, no approval decision', () => {
    expect(Object.keys(evaluate(base()))).toEqual(['flags']);
    expect(Object.keys(evaluate(base({ data: unsigned() })))).toEqual(['flags']);
  });

  it('POD_SIGNATURE_DISPUTED is never raised any more', () => {
    const typed = unsigned();
    typed.consigneeReceipt.present = f(true, 1, 'user');
    const inputs = [base(), base({ data: unsigned() }), base({ data: typed }), base({ moment: 'PICKUP' })];
    for (const input of inputs) expect(codes(evaluate(input))).not.toContain('POD_SIGNATURE_DISPUTED');
  });

  it("a legacy phone edit (source 'user', true) is not evidence: still POD_INCOMPLETE", () => {
    const d = unsigned();
    d.consigneeReceipt.present = f(true, 1, 'user');
    expect(codes(evaluate(base({ data: d })))).toEqual(['POD_INCOMPLETE']);
  });

  it("a clerk's value (source 'office') or an extracted true counts as evidence", () => {
    const office = unsigned();
    office.consigneeReceipt.present = f(true, 1, 'office');
    expect(codes(evaluate(base({ data: office })))).toEqual([]);
    const extracted = unsigned();
    extracted.consigneeReceipt.stampPresent = f(true, 0.93);
    expect(codes(evaluate(base({ data: extracted })))).toEqual([]);
  });

  it('a clean input yields no warn or block flag', () => {
    const r = evaluate(base());
    expect(r.flags.filter((x) => x.severity !== 'info')).toEqual([]);
  });
});

describe('severities and params', () => {
  it('POD_INCOMPLETE is a block', () => {
    expect(evaluate(base({ data: unsigned() })).flags[0]).toMatchObject({ code: 'POD_INCOMPLETE', severity: 'block' });
  });

  it('DATA_MISMATCH carries params.field; DUPLICATE_SUSPECTED carries params.publicId', () => {
    const r = evaluate(
      base({ compareIssues: [{ path: 'goods.packagesTotal', code: 'DATA_MISMATCH', message: 'm' }], duplicateOf: 'CMR-ABCD-EFGH' }),
    );
    expect(r.flags.find((x) => x.code === 'DATA_MISMATCH')?.params).toEqual({ field: 'goods.packagesTotal' });
    expect(r.flags.find((x) => x.code === 'DUPLICATE_SUSPECTED')?.params).toEqual({ publicId: 'CMR-ABCD-EFGH' });
  });

  it('every flag severity comes from FLAG_SEVERITY and flags are sorted block, warn, info', () => {
    const r = evaluate(
      base({
        data: unsigned(),
        match: { status: 'UNMATCHED', exactRef: false, orderId: null },
        duplicateOf: 'CMR-ABCD-EFGH',
        qualityOverrides: [{ page: 1, reason: 'x' }],
      }),
    );
    for (const x of r.flags) expect(x.severity).toBe(FLAG_SEVERITY[x.code]);
    const order = { block: 0, warn: 1, info: 2 } as const;
    const sev = r.flags.map((x) => order[x.severity]);
    expect(sev).toEqual([...sev].sort((a, b) => a - b));
  });
});

describe('confidence and confirmation', () => {
  const lowCity = () => {
    const d = cleanData();
    d.delivery.place.city = f('Poznań', 0.7);
    return d;
  };

  it('a key field at 0.7 that nobody confirmed -> LOW_CONFIDENCE', () => {
    const r = evaluate(base({ data: lowCity() }));
    expect(codes(r)).toEqual(['LOW_CONFIDENCE']);
    expect(r.flags[0]!.params).toMatchObject({ fields: 'delivery.place.city' });
  });

  it('the same field confirmed by a person -> no flag', () => {
    const d = lowCity();
    d.delivery.place.city = f('Poznań', 1, 'office');
    expect(codes(evaluate(base({ data: d })))).toEqual([]);
  });

  it('userConfirmedPaths also counts as confirmed', () => {
    expect(codes(evaluate(base({ data: lowCity(), userConfirmedPaths: ['delivery.place.city'] })))).toEqual([]);
  });

  it('between the confirm threshold and 0.9 there is no flag (no auto-approval threshold any more)', () => {
    const d = cleanData();
    d.consignee.name = f('Wartha Hurtownia Test Sp. z o.o.', 0.87);
    expect(codes(evaluate(base({ data: d })))).toEqual([]);
  });

  it('a validator finding on a field nobody confirmed shows up as LOW_CONFIDENCE', () => {
    const d = cleanData();
    d.otherIndications.tractorPlate = f('???', 0.3);
    const r = evaluate(
      base({ data: d, ruleIssues: [{ path: 'otherIndications.tractorPlate', code: 'PLATE_INVALID', message: 'p' }] }),
    );
    expect(codes(r)).toEqual(['LOW_CONFIDENCE']);
  });

  it('a re-parsed weight (WEIGHT_REPARSED) is a correction and raises no flag', () => {
    const r = evaluate(base({ ruleIssues: [{ path: 'goods[0].grossWeightKg', code: 'WEIGHT_REPARSED', message: 'r' }] }));
    expect(codes(r)).toEqual([]);
  });

  it('a stamp alone is box-24 evidence (the unsigned signature field is exempt)', () => {
    const d = cleanData();
    d.consigneeReceipt.present = f(false, 0.9);
    d.consigneeReceipt.stampPresent = f(true, 0.93);
    expect(codes(evaluate(base({ data: d })))).toEqual([]);
  });
});

describe('determinism and no sampling (D-16)', () => {
  it('same input twice gives deep-equal output', () => {
    const input = base({ data: unsigned(), match: { status: 'SUGGESTED', exactRef: false, orderId: null }, duplicateOf: 'CMR-ABCD-EFGH' });
    expect(evaluate(input)).toEqual(evaluate(structuredClone(input)));
  });

  it('100 clean inputs all yield the same empty flag list', () => {
    for (let i = 0; i < 100; i++) expect(evaluate(base()).flags).toEqual([]);
  });
});
