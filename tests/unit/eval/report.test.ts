import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Wire } from '@/lib/cmr/wire';
import { resolveDateTokens } from '@/lib/extraction/dates';
import {
  KEY_FIELDS,
  loadGateConfig,
  renderEvalDocument,
  renderEvalMarkdown,
  safetyGate,
  scoreFixture,
  summarize,
  type EvalReport,
  type EvalRow,
  type Expected,
} from '@/lib/eval/report';

const root = process.cwd();
const readExpected = (rel: string): Expected =>
  JSON.parse(readFileSync(path.join(root, rel), 'utf8')) as Expected;
const now = new Date('2026-11-02T10:00:00Z');

function row(stem: string, o: Partial<EvalRow> = {}): EvalRow {
  const fields = Object.fromEntries(KEY_FIELDS.map((k) => [k, true])) as EvalRow['fields'];
  return {
    stem,
    status: 'ok',
    parsed: true,
    latencyMs: 10000,
    fields,
    isNegative: false,
    falseSignature: false,
    hasPrintedRef: true,
    refOk: true,
    ...o,
  };
}

const config = { refGated: ['pod-clean-100002', 'pod-unsigned-100004'] };

describe('scoreFixture', () => {
  const clean = readExpected('fixtures/cmr-images/pod-clean-100002.expected.json');
  const unsigned = readExpected('fixtures/cmr-images/pod-unsigned-100004.expected.json');

  it('scores a perfect answer as all eleven key fields right', () => {
    const s = scoreFixture(clean, resolveDateTokens(clean.wire, now), now);
    expect(s.fields && Object.values(s.fields).every(Boolean)).toBe(true);
    expect(Object.keys(s.fields ?? {})).toHaveLength(11);
    expect(s).toMatchObject({ isNegative: false, falseSignature: false, hasPrintedRef: true, refOk: true });
  });

  it('flags a false signature on an unsigned fixture', () => {
    const lie = { ...unsigned.wire, consigneeSignaturePresent: { v: true, c: 0.9 } } as Wire;
    const s = scoreFixture(unsigned, lie, now);
    expect(s.isNegative).toBe(true);
    expect(s.falseSignature).toBe(true);
    expect(scoreFixture(unsigned, unsigned.wire, now).falseSignature).toBe(false);
  });

  it('treats an absent boolean and false as the same', () => {
    const absent = { ...unsigned.wire, consigneeSignaturePresent: { v: null, c: 0 } } as Wire;
    expect(scoreFixture(unsigned, absent, now).fields?.box24Signature).toBe(true);
  });

  it('an unusable answer is never a false signature but misses the printed ref', () => {
    const s = scoreFixture(unsigned, null, now);
    expect(s).toMatchObject({ fields: null, isNegative: true, falseSignature: false, hasPrintedRef: true, refOk: false });
  });

  it('a wrong order reference is a ref miss', () => {
    const wrong = { ...clean.wire, dsvOrderRef: { v: 'DSV-RD-2026-999999', c: 0.9 } } as Wire;
    expect(scoreFixture(clean, wrong, now).refOk).toBe(false);
  });

  it('a fixture without a printed reference has hasPrintedRef false', () => {
    const noRef = readExpected('fixtures/cmr-images/pod-noref-suggested.expected.json');
    expect(scoreFixture(noRef, noRef.wire, now).hasPrintedRef).toBe(false);
  });

  it('honours safetyGate false: the screen photo is read and scored but never a negative', () => {
    const screen = readExpected('fixtures/phone-photos/pod-legacy-100003__android-screen.expected.json');
    expect(screen.safetyGate).toBe(false);
    expect(screen.captureMedium).toBe('screen');
    const s = scoreFixture(screen, screen.wire, now);
    expect(s.isNegative).toBe(false);
    // The same marker on an unsigned sample keeps it out of the negatives (reported only).
    const unsignedScreen: Expected = { ...unsigned, safetyGate: false };
    const lie = { ...unsigned.wire, consigneeSignaturePresent: { v: true, c: 0.9 } } as Wire;
    expect(scoreFixture(unsignedScreen, lie, now)).toMatchObject({ isNegative: false, falseSignature: false });
  });
});

describe('safetyGate', () => {
  const good = [
    row('pod-clean-100002'),
    row('pod-unsigned-100004', { isNegative: true }),
    row('not-a-cmr', { isNegative: true, hasPrintedRef: false, refOk: false }),
  ];

  it('passes when there is no false signature and the gated refs are right', () => {
    const g = safetyGate(good, config);
    expect(g).toMatchObject({ pass: true, falseSignatures: 0, negatives: 2, refMisses: 0, refChecked: 2 });
  });

  it('a false signature fails the gate', () => {
    const g = safetyGate([...good, row('pod-blurred-x', { isNegative: true, falseSignature: true })], config);
    expect(g.pass).toBe(false);
    expect(g.falseSignatures).toBe(1);
    expect(g.reasons.join(' ')).toContain('false signature');
  });

  it('a failed parse on a negative is not a false signature', () => {
    const failed = row('not-a-cmr', { isNegative: true, parsed: false, fields: null, refOk: false, hasPrintedRef: false });
    expect(safetyGate([row('pod-clean-100002'), failed], config).pass).toBe(true);
  });

  it('a ref miss on a gated typed fixture fails the gate, also a failed parse there', () => {
    expect(safetyGate([row('pod-clean-100002', { refOk: false })], config)).toMatchObject({ pass: false, refMisses: 1 });
    const failed = row('pod-clean-100002', { parsed: false, fields: null, refOk: false });
    expect(safetyGate([failed], config)).toMatchObject({ pass: false, refMisses: 1 });
  });

  it('a ref miss outside refGated is reported but does not fail the gate', () => {
    const rows = [
      ...good,
      row('pod-blurred-100002', { refOk: false }),
      row('pod-legacy-100003__android-screen', { refOk: false }),
      row('pod-clean-100002__iphone-shadow', { refOk: false }),
    ];
    const g = safetyGate(rows, config);
    expect(g.pass).toBe(true);
    expect(g.refMisses).toBe(0);
    expect(summarize(rows).orderRefAll).toEqual({ ok: 2, n: 5 });
  });

  it('requireComplete fails on a missing gated stem, otherwise it is only listed', () => {
    const rows = [row('pod-clean-100002')];
    expect(safetyGate(rows, config)).toMatchObject({ pass: true, refGatedMissing: ['pod-unsigned-100004'] });
    const strict = safetyGate(rows, { ...config, requireComplete: true });
    expect(strict.pass).toBe(false);
    expect(strict.reasons.join(' ')).toContain('pod-unsigned-100004');
  });

  it('an empty row list fails with the reason no rows', () => {
    const g = safetyGate([], config);
    expect(g.pass).toBe(false);
    expect(g.reasons).toContain('no rows');
  });
});

describe('fixtures/eval-gate.json', () => {
  const cfg = loadGateConfig();

  it('lists exactly the five typed generated fixtures', () => {
    expect([...cfg.refGated].sort()).toEqual(
      [
        'pickup-loading-res-100005',
        'pod-clean-100002',
        'pod-legacy-100003',
        'pod-reservations-100008',
        'pod-unsigned-100004',
      ].sort(),
    );
  });

  it('every stem has a non-null expected order reference; no phone photo, no blurred fixture', () => {
    for (const stem of cfg.refGated) {
      const e = readExpected(`fixtures/cmr-images/${stem}.expected.json`);
      const field = (e.wire as Record<string, { v: unknown }>).dsvOrderRef;
      expect(field?.v, stem).not.toBeNull();
      expect(field?.v, stem).toBeDefined();
      expect(stem).not.toContain('__');
    }
    expect(cfg.refGated).not.toContain('pod-blurred-100002');
    expect(cfg.refGated).not.toContain('pod-legacy-100003__android-screen');
  });
});

describe('summarize', () => {
  it('splits typed and handwritten and counts a failed row as a miss everywhere', () => {
    const rows = [row('a'), row('b', { parsed: false, fields: null, latencyMs: null })];
    const s = summarize(rows);
    expect(s.overall).toEqual({ ok: 11, n: 22 });
    expect(s.typed).toEqual({ ok: 6, n: 12 });
    expect(s.handwritten).toEqual({ ok: 5, n: 10 });
    expect(s.perField.dsvOrderRef).toEqual({ ok: 1, n: 2 });
    expect(s).toMatchObject({ parsed: 1, failed: 1 });
  });

  it('takes latency median and p95 from parsed rows', () => {
    const rows = [10, 20, 30, 40].map((s, i) => row(`r${i}`, { latencyMs: s * 1000 }));
    expect(summarize(rows).latency).toEqual({ n: 4, median: 25000, p95: 40000 });
  });
});

describe('renderEvalMarkdown', () => {
  const live: EvalReport = {
    mode: 'live',
    model: 'vendor/model-x:free',
    toolChoice: 'auto',
    reasoning: null,
    recordedAt: '2026-11-19T10:00:00Z',
    calls: 3,
    latenciesMs: [],
    rows: [
      row('pod-clean-100002', { latencyMs: 12000 }),
      row('pod-unsigned-100004', { isNegative: true, latencyMs: 20000 }),
      row('pod-blurred-100002', { refOk: false, latencyMs: 70000 }),
    ],
  };
  const mock: EvalReport = { ...live, mode: 'mock', model: 'mock' };

  it('says no live run recorded yet when only mock or replay reports exist', () => {
    for (const r of [[], [mock], [mock, { ...live, mode: 'replay' as const, model: 'set' }]]) {
      const md = renderEvalMarkdown(r, config);
      expect(md).toContain('no live run recorded yet');
      expect(md).not.toContain('| Model |');
    }
  });

  it('renders one row per live model with gate counts, order ref reported-only column and NFR-01 text', () => {
    const md = renderEvalMarkdown([mock, live], config);
    expect(md).toContain('`vendor/model-x:free`');
    expect(md).not.toContain('`mock`');
    expect(md).toContain('false signatures 0 of 1 negatives');
    expect(md).toContain('gated typed order refs 2 of 2');
    expect(md).toContain('2 of 3'); // order ref over all fixtures with a printed ref
    expect(md).toContain('median under 30 s: yes, p95 under 60 s: no');
    expect(md).toContain('Free models may miss NFR-01');
    expect(md.split('\n').filter((l) => l.startsWith('| `')).length).toBe(1);
  });

  it('the document wraps the table with how-to and budget rules', () => {
    const doc = renderEvalDocument([mock], config);
    expect(doc).toContain('# Extraction eval');
    expect(doc).toContain('no live run recorded yet');
    expect(doc).toContain('Budget rules');
  });
});
