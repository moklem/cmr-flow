import { describe, expect, it } from 'vitest';
import { emptyCmrFields, emptyGoodsLine, type CmrFields } from '@/lib/cmr/schema';
import { evaluate, type EvaluateInput } from '@/lib/validation/evaluate';
import { FLAG_SEVERITY } from '@/lib/validation/types';

const f = <T>(value: T, confidence = 0.95, source: 'typed' | 'user' | 'handwritten' = 'typed') => ({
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

const CONFIG = { autoApprove: true, autoApproveThreshold: 0.9, confirmThreshold: 0.85 };

function base(over: Partial<EvaluateInput> = {}): EvaluateInput {
  return {
    data: cleanData(),
    ruleIssues: [],
    compareIssues: [],
    match: { status: 'MATCHED', exactRef: true, orderId: 'o1' },
    moment: 'DELIVERY_POD',
    podAssertion: null,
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
  decision: 'APPROVED' | 'NEEDS_REVIEW';
};

const rows: Row[] = [
  { name: 'clean delivery POD, exact ref, signature present, all key confidences >= 0.9', input: base(), flags: [], decision: 'APPROVED' },
  {
    name: 'same, AUTO_APPROVE off',
    input: base({ config: { ...CONFIG, autoApprove: false } }),
    flags: [],
    decision: 'NEEDS_REVIEW',
  },
  {
    name: 'D-14: scored-only MATCHED (no exact ref) never approves',
    input: base({ match: { status: 'MATCHED', exactRef: false, orderId: 'o1' } }),
    flags: [],
    decision: 'NEEDS_REVIEW',
  },
  {
    name: 'box 24 signature and stamp both false, no assertion -> POD_INCOMPLETE',
    input: base({ data: unsigned() }),
    flags: ['POD_INCOMPLETE'],
    decision: 'NEEDS_REVIEW',
  },
  {
    name: "same with podAssertion 'present' -> POD_SIGNATURE_DISPUTED, never approves",
    input: base({ data: unsigned(), podAssertion: 'present' }),
    flags: ['POD_SIGNATURE_DISPUTED'],
    decision: 'NEEDS_REVIEW',
  },
  {
    name: "same with podAssertion 'not_signed' -> POD_INCOMPLETE",
    input: base({ data: unsigned(), podAssertion: 'not_signed' }),
    flags: ['POD_INCOMPLETE'],
    decision: 'NEEDS_REVIEW',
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
    decision: 'NEEDS_REVIEW',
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
    decision: 'NEEDS_REVIEW',
  },
  {
    name: 'compare issue -> DATA_MISMATCH',
    input: base({ compareIssues: [{ path: 'goods.packagesTotal', code: 'DATA_MISMATCH', message: 'Packages 23 differ' }] }),
    flags: ['DATA_MISMATCH'],
    decision: 'NEEDS_REVIEW',
  },
  {
    name: "documentType 'other' -> NOT_A_CMR only (no noise flags)",
    input: base({ documentType: 'other', data: emptyCmrFields(), match: { status: 'UNMATCHED', exactRef: false, orderId: null } }),
    flags: ['NOT_A_CMR'],
    decision: 'NEEDS_REVIEW',
  },
  {
    name: 'UNMATCHED -> ORDER_UNMATCHED',
    input: base({ match: { status: 'UNMATCHED', exactRef: false, orderId: null } }),
    flags: ['ORDER_UNMATCHED'],
    decision: 'NEEDS_REVIEW',
  },
  {
    name: 'SUGGESTED -> ORDER_SUGGESTED',
    input: base({ match: { status: 'SUGGESTED', exactRef: false, orderId: null } }),
    flags: ['ORDER_SUGGESTED'],
    decision: 'NEEDS_REVIEW',
  },
  {
    name: 'duplicate -> DUPLICATE_SUSPECTED',
    input: base({ duplicateOf: 'CMR-ABCD-EFGH' }),
    flags: ['DUPLICATE_SUSPECTED'],
    decision: 'NEEDS_REVIEW',
  },
  {
    name: 'partial extraction -> EXTRACTION_PARTIAL even if everything else is clean (D-04)',
    input: base({ parseStatus: 'partial' }),
    flags: ['EXTRACTION_PARTIAL'],
    decision: 'NEEDS_REVIEW',
  },
  {
    name: 'quality override (info) does not block approval',
    input: base({ qualityOverrides: [{ page: 1, reason: 'blurry' }] }),
    flags: ['QUALITY_OVERRIDE'],
    decision: 'APPROVED',
  },
  {
    name: 'pickup moment with no box-24 data -> no POD_INCOMPLETE, can approve',
    input: base({ moment: 'PICKUP', data: (() => { const d = unsigned(); d.consigneeReceipt.date = f(null, 0); return d; })() }),
    flags: [],
    decision: 'APPROVED',
  },
  {
    name: 'documentType unknown -> LOW_CONFIDENCE, review',
    input: base({ documentType: 'unknown' }),
    flags: ['LOW_CONFIDENCE'],
    decision: 'NEEDS_REVIEW',
  },
];

describe('evaluate: one row per scenario', () => {
  it.each(rows)('$name', ({ input, flags, decision }) => {
    const r = evaluate(input);
    expect(codes(r).sort()).toEqual([...flags].sort());
    expect(r.decision).toBe(decision);
    if (decision === 'APPROVED') expect(r.reasons).toEqual([]);
    else expect(r.reasons.length).toBeGreaterThan(0);
  });
});

describe('"Not signed" from the phone (FR-B-19)', () => {
  it('a detected signature does not stop POD_INCOMPLETE and approval when the driver says it is not signed', () => {
    const r = evaluate(base({ podAssertion: 'not_signed' }));
    expect(codes(r)).toEqual(['POD_INCOMPLETE']);
    expect(r.decision).toBe('NEEDS_REVIEW');
  });

  it("'present' with a detected signature changes nothing (the document is the evidence)", () => {
    const r = evaluate(base({ podAssertion: 'present' }));
    expect(codes(r)).toEqual([]);
    expect(r.decision).toBe('APPROVED');
  });
});

describe('severities and params', () => {
  it('POD_INCOMPLETE is a block, POD_SIGNATURE_DISPUTED a warn', () => {
    expect(evaluate(base({ data: unsigned() })).flags[0]).toMatchObject({ code: 'POD_INCOMPLETE', severity: 'block' });
    expect(evaluate(base({ data: unsigned(), podAssertion: 'present' })).flags[0]).toMatchObject({
      code: 'POD_SIGNATURE_DISPUTED',
      severity: 'warn',
    });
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

describe('confidence and user confirmation', () => {
  const lowCity = () => {
    const d = cleanData();
    d.delivery.place.city = f('Poznań', 0.7);
    return d;
  };

  it('a key field at 0.7 that nobody confirmed -> LOW_CONFIDENCE, review', () => {
    const r = evaluate(base({ data: lowCity() }));
    expect(codes(r)).toEqual(['LOW_CONFIDENCE']);
    expect(r.flags[0]!.params).toMatchObject({ fields: 'delivery.place.city' });
    expect(r.decision).toBe('NEEDS_REVIEW');
  });

  it('the same field confirmed by the user -> no flag, approved when otherwise clean', () => {
    const d = lowCity();
    d.delivery.place.city = f('Poznań', 1, 'user');
    const r = evaluate(base({ data: d }));
    expect(codes(r)).toEqual([]);
    expect(r.decision).toBe('APPROVED');
  });

  it('userConfirmedPaths also counts as confirmed', () => {
    const r = evaluate(base({ data: lowCity(), userConfirmedPaths: ['delivery.place.city'] }));
    expect(codes(r)).toEqual([]);
    expect(r.decision).toBe('APPROVED');
  });

  it('between the confirm and the approve threshold: no flag, but no auto-approval either', () => {
    const d = cleanData();
    d.consignee.name = f('Wartha Hurtownia Test Sp. z o.o.', 0.87);
    const r = evaluate(base({ data: d }));
    expect(codes(r)).toEqual([]);
    expect(r.decision).toBe('NEEDS_REVIEW');
    expect(r.reasons.join(' ')).toContain('consignee.name');
  });

  it('a validator finding on a field nobody confirmed shows up as LOW_CONFIDENCE and blocks approval', () => {
    const d = cleanData();
    d.otherIndications.tractorPlate = f('???', 0.3);
    const r = evaluate(base({ data: d, ruleIssues: [{ path: 'otherIndications.tractorPlate', code: 'PLATE_INVALID', message: 'p' }] }));
    expect(codes(r)).toEqual(['LOW_CONFIDENCE']);
    expect(r.decision).toBe('NEEDS_REVIEW');
  });

  it('a re-parsed weight (WEIGHT_REPARSED) is a correction and does not block', () => {
    const r = evaluate(base({ ruleIssues: [{ path: 'goods[0].grossWeightKg', code: 'WEIGHT_REPARSED', message: 'r' }] }));
    expect(r.decision).toBe('APPROVED');
  });

  it('a missing compared value is not a clean comparison', () => {
    const d = cleanData();
    d.consignee.name = f(null, 0.95);
    expect(evaluate(base({ data: d })).decision).toBe('NEEDS_REVIEW');
  });

  it('model confidence of 1.0 on every field does not approve a scored-only match (D-14)', () => {
    const d = cleanData();
    d.otherIndications.dsvOrderRef = f(null, 1);
    const r = evaluate(base({ data: d, match: { status: 'MATCHED', exactRef: false, orderId: 'o1' } }));
    expect(r.decision).toBe('NEEDS_REVIEW');
  });

  it('D-14: scored-only MATCHED and POD_SIGNATURE_DISPUTED never approve, even with every other signal clean', () => {
    const scored = evaluate(base({ match: { status: 'MATCHED', exactRef: false, orderId: 'o1' } }));
    expect(scored.decision).toBe('NEEDS_REVIEW');
    const d = unsigned();
    const disputed = evaluate(base({ data: d, podAssertion: 'present' }));
    expect(disputed.decision).toBe('NEEDS_REVIEW');
    expect(codes(disputed)).toContain('POD_SIGNATURE_DISPUTED');
    // the assertion is not evidence even when the user also confirmed the key fields
    const confirmed = evaluate(
      base({ data: d, podAssertion: 'present', userConfirmedPaths: ['consigneeReceipt.present', 'consigneeReceipt.stampPresent', 'consigneeReceipt.date'] }),
    );
    expect(confirmed.decision).toBe('NEEDS_REVIEW');
  });

  it('a signature typed in by the person at the phone (source user) is a claim, not evidence', () => {
    const d = unsigned();
    d.consigneeReceipt.present = f(true, 1, 'user');
    const r = evaluate(base({ data: d }));
    expect(codes(r)).toEqual(['POD_SIGNATURE_DISPUTED']);
    expect(r.decision).toBe('NEEDS_REVIEW');
  });

  it('a stamp alone is box-24 evidence (the unsigned signature field is exempt)', () => {
    const d = cleanData();
    d.consigneeReceipt.present = f(false, 0.9);
    d.consigneeReceipt.stampPresent = f(true, 0.93);
    const r = evaluate(base({ data: d }));
    expect(codes(r)).toEqual([]);
    expect(r.decision).toBe('APPROVED');
  });
});

describe('determinism and no sampling (D-16)', () => {
  it('same input twice gives deep-equal output', () => {
    const input = base({ data: unsigned(), match: { status: 'SUGGESTED', exactRef: false, orderId: null }, duplicateOf: 'CMR-ABCD-EFGH' });
    expect(evaluate(input)).toEqual(evaluate(structuredClone(input)));
  });

  it('100 clean inputs all approve', () => {
    for (let i = 0; i < 100; i++) expect(evaluate(base()).decision).toBe('APPROVED');
  });
});
