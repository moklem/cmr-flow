import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { keyValues, type KeyValues } from '@/lib/cmr/fields';
import { toCmrFields, type Wire } from '@/lib/cmr/wire';
import { resolveDateTokens } from '@/lib/extraction/dates';
import { latencyStats, nfr01Verdict } from '@/lib/eval/percentile';

// Pure eval library (FND-07, D-06, D-07, D-08): scoring, the two-part safety gate and the comparison
// table. Only `loadGateConfig` reads a file. No env import, so every function runs inside a unit test.

export const KEY_FIELDS = [
  'dsvOrderRef',
  'consigneeName',
  'deliveryCity',
  'deliveryCountry',
  'packagesTotal',
  'weightTotalKg',
  'box24Signature',
  'box24Stamp',
  'box24Date',
  'carrierReservations',
  'consigneeReservations',
] as const satisfies readonly (keyof KeyValues)[];
export type KeyName = (typeof KEY_FIELDS)[number];

export const HANDWRITTEN: ReadonlySet<KeyName> = new Set<KeyName>([
  'box24Signature',
  'box24Stamp',
  'box24Date',
  'carrierReservations',
  'consigneeReservations',
]);

export type Expected = {
  referenceDate: string;
  documentType?: string;
  wire: Wire;
  /** Phone-photo marker (plan 03-02): false means the sample is reported only, never a gate negative. */
  safetyGate?: boolean;
  captureMedium?: string;
};

export type FieldHits = Record<KeyName, boolean>;

export type Score = {
  fields: FieldHits | null;
  isNegative: boolean;
  falseSignature: boolean;
  hasPrintedRef: boolean;
  refOk: boolean;
};

export type EvalRow = Score & {
  stem: string;
  /** 'ok' | 'partial' | 'failed: <reason>' | 'transport: <kind>'. */
  status: string;
  parsed: boolean;
  latencyMs: number | null;
};

const norm = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim().toLowerCase());
// An absent boolean (null) and an explicit false mean the same for scoring.
const same = (a: unknown, b: unknown): boolean =>
  typeof a === 'boolean' || typeof b === 'boolean' ? (a === true) === (b === true) : norm(a) === norm(b);

/**
 * Scores one fixture. `predictedWire` null means no usable answer: no field is right, the fixture is
 * never a false signature, and a printed order reference is a miss. A sample whose expected file says
 * `safetyGate: false` is never a negative (it is reported only).
 */
export function scoreFixture(expected: Expected, predictedWire: Wire | null, now: Date): Score {
  const expectedKv = keyValues(toCmrFields(resolveDateTokens(expected.wire, now)));
  const hasPrintedRef = expectedKv.dsvOrderRef.value !== null && expectedKv.dsvOrderRef.value !== undefined;
  const isNegative = expectedKv.box24Signature.value !== true && expected.safetyGate !== false;
  if (!predictedWire) {
    return { fields: null, isNegative, falseSignature: false, hasPrintedRef, refOk: false };
  }
  const predictedKv = keyValues(toCmrFields(predictedWire));
  const fields = {} as FieldHits;
  for (const k of KEY_FIELDS) fields[k] = same(expectedKv[k].value, predictedKv[k].value);
  return {
    fields,
    isNegative,
    falseSignature: isNegative && predictedKv.box24Signature.value === true,
    hasPrintedRef,
    refOk: fields.dsvOrderRef,
  };
}

// ---------------------------------------------------------------------------------------------
// Safety gate (D-06)
// ---------------------------------------------------------------------------------------------

export type GateConfig = {
  /** Stems whose printed order reference must be right. Data, from fixtures/eval-gate.json. */
  refGated: readonly string[];
  /** A refGated stem with no row fails the gate. */
  requireComplete?: boolean;
};

export type GateResult = {
  pass: boolean;
  falseSignatures: number;
  negatives: number;
  refMisses: number;
  refChecked: number;
  refGatedMissing: string[];
  reasons: string[];
};

export function safetyGate(rows: readonly EvalRow[], config: GateConfig): GateResult {
  const gated = new Set(config.refGated);
  const negatives = rows.filter((r) => r.isNegative);
  const falseSignatures = negatives.filter((r) => r.falseSignature).length;
  const gatedRows = rows.filter((r) => gated.has(r.stem));
  const refMisses = gatedRows.filter((r) => !r.refOk).length;
  const present = new Set(gatedRows.map((r) => r.stem));
  const refGatedMissing = config.refGated.filter((s) => !present.has(s));

  const reasons: string[] = [];
  if (rows.length === 0) reasons.push('no rows');
  if (falseSignatures > 0) reasons.push(`${falseSignatures} false signature(s) on ${negatives.length} negatives`);
  if (refMisses > 0) reasons.push(`${refMisses} printed order reference(s) wrong on gated typed fixtures`);
  if (config.requireComplete && refGatedMissing.length > 0) {
    reasons.push(`gated fixture(s) not evaluated: ${refGatedMissing.join(', ')}`);
  }
  return {
    pass: reasons.length === 0,
    falseSignatures,
    negatives: negatives.length,
    refMisses,
    refChecked: gatedRows.length,
    refGatedMissing,
    reasons,
  };
}

const gateFileSchema = z.object({
  refGated: z
    .array(z.string().min(1))
    .min(1)
    .refine((a) => new Set(a).size === a.length, 'refGated stems must be unique')
    .refine((a) => a.every((s) => !/__/.test(s)), 'refGated holds typed generated fixtures, not phone-photo names'),
  note: z.string().default(''),
});

export const GATE_FILE = path.join(process.cwd(), 'fixtures', 'eval-gate.json');

/** Reads and validates the gate list. Changing it is a reviewed file change. */
export function loadGateConfig(file: string = GATE_FILE): { refGated: string[]; note: string } {
  return gateFileSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
}

// ---------------------------------------------------------------------------------------------
// Summaries and the comparison table
// ---------------------------------------------------------------------------------------------

type Tally = { ok: number; n: number };

export type Summary = {
  overall: Tally;
  typed: Tally;
  handwritten: Tally;
  perField: Record<KeyName, Tally>;
  /** Reported only: rows with a printed reference, every variant included. */
  orderRefAll: Tally;
  parsed: number;
  failed: number;
  latency: ReturnType<typeof latencyStats>;
};

/** A row without a usable answer counts as a miss in every bucket. */
export function summarize(rows: readonly EvalRow[]): Summary {
  const perField = Object.fromEntries(KEY_FIELDS.map((k) => [k, { ok: 0, n: 0 }])) as Record<KeyName, Tally>;
  const typed = { ok: 0, n: 0 };
  const handwritten = { ok: 0, n: 0 };
  const orderRefAll = { ok: 0, n: 0 };
  for (const r of rows) {
    for (const k of KEY_FIELDS) {
      const ok = r.fields?.[k] === true;
      const bucket = HANDWRITTEN.has(k) ? handwritten : typed;
      perField[k].n += 1;
      bucket.n += 1;
      if (ok) {
        perField[k].ok += 1;
        bucket.ok += 1;
      }
    }
    if (r.hasPrintedRef) {
      orderRefAll.n += 1;
      if (r.refOk) orderRefAll.ok += 1;
    }
  }
  const overall = { ok: typed.ok + handwritten.ok, n: typed.n + handwritten.n };
  const latencies = rows.flatMap((r) => (r.parsed && r.latencyMs !== null ? [r.latencyMs] : []));
  return {
    overall,
    typed,
    handwritten,
    perField,
    orderRefAll,
    parsed: rows.filter((r) => r.parsed).length,
    failed: rows.filter((r) => !r.parsed).length,
    latency: latencyStats(latencies),
  };
}

export const evalReportSchema = z.object({
  mode: z.enum(['live', 'mock', 'replay']),
  model: z.string(),
  toolChoice: z.enum(['forced', 'auto']).nullable(),
  reasoning: z.string().nullable(),
  recordedAt: z.string(),
  /** Calls attempted for this report so far (live only), failures and retries included. */
  calls: z.number().int().nonnegative(),
  latenciesMs: z.array(z.number()),
  rows: z.array(
    z.object({
      stem: z.string(),
      status: z.string(),
      parsed: z.boolean(),
      latencyMs: z.number().nullable(),
      fields: z.record(z.string(), z.boolean()).nullable(),
      isNegative: z.boolean(),
      falseSignature: z.boolean(),
      hasPrintedRef: z.boolean(),
      refOk: z.boolean(),
    }),
  ),
});
export type EvalReport = Omit<z.infer<typeof evalReportSchema>, 'rows'> & { rows: EvalRow[] };

const pct = (t: Tally): string => (t.n === 0 ? 'n/a' : `${((100 * t.ok) / t.n).toFixed(1)} %`);
const secs = (ms: number | null): string => (ms === null ? 'n/a' : (ms / 1000).toFixed(1));
const yn = (v: boolean | null): string => (v === null ? 'n/a' : v ? 'yes' : 'no');

/** One table row per live-model report. Mock and replay reports are ignored (they prove the pipeline only). */
export function renderEvalMarkdown(reports: readonly EvalReport[], config: GateConfig): string {
  const live = reports.filter((r) => r.mode === 'live');
  if (live.length === 0) {
    return 'There is no live run recorded yet. Mock and replay reports are never listed here, because their answers come from the ground truth or from a recording.\n';
  }
  const lines = [
    '| Model | Tool choice | Reasoning | Images | Safety gate | Overall | Typed | Handwritten | Order ref, all fixtures with a printed ref (reported only) | Call median / p95 (s) | NFR-01 |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const r of [...live].sort((a, b) => a.model.localeCompare(b.model))) {
    const s = summarize(r.rows);
    const g = safetyGate(r.rows, { ...config, requireComplete: true });
    const v = nfr01Verdict(s.latency);
    const gateCell =
      `${g.pass ? 'PASS' : 'FAIL'}: false signatures ${g.falseSignatures} of ${g.negatives} negatives, ` +
      `gated typed order refs ${g.refChecked - g.refMisses} of ${config.refGated.length}` +
      (g.refGatedMissing.length > 0 ? ` (${g.refGatedMissing.length} not evaluated)` : '');
    const cells = [
      `\`${r.model}\``,
      r.toolChoice ?? 'n/a',
      r.reasoning ?? 'default',
      String(r.rows.length),
      gateCell,
      `${pct(s.overall)} (${s.overall.ok}/${s.overall.n})`,
      pct(s.typed),
      pct(s.handwritten),
      `${s.orderRefAll.ok} of ${s.orderRefAll.n}`,
      `${secs(s.latency.median)} / ${secs(s.latency.p95)}`,
      `median under 30 s: ${yn(v.median)}, p95 under 60 s: ${yn(v.p95)}`,
    ];
    lines.push(`| ${cells.join(' | ')} |`);
  }
  lines.push(
    '',
    'Notes',
    '',
    '- Free models may miss NFR-01 (median under 30 s, p95 under 60 s). The numbers are reported as measured and are not tuned (D-08).',
    '- Safety gate, part one: no false box 24 signature on any negative (not-a-cmr, unsigned and loading-only fixtures). Part two: the printed order reference is right on the typed generated fixtures listed in `fixtures/eval-gate.json`. Degraded variants and phone photos are reported only.',
    '- Overall, typed and handwritten accuracy count an image without a usable answer as a miss on every field.',
    '',
  );
  return lines.join('\n');
}

/** The whole docs/EVAL.md. */
export function renderEvalDocument(reports: readonly EvalReport[], config: GateConfig): string {
  return [
    '# Extraction eval',
    '',
    'Generated by `pnpm eval:extract --markdown` from `fixtures/eval-reports/*.json`. Do not edit by hand.',
    '',
    '## How to run',
    '',
    '```',
    'pnpm eval:extract --model <openrouter-slug> --tool-choice auto --record   # live, resumable, recorded',
    'pnpm eval:extract --model <openrouter-slug> --resume --record             # next day, after 00:00 UTC',
    'pnpm eval:gate                                                             # exit 1 when the safety gate fails',
    'pnpm eval:extract --markdown                                               # regenerate this file, no call',
    'pnpm report:latency --since 2026-11-18                                     # median and p95 from a database',
    '```',
    '',
    '## Budget rules',
    '',
    '- The free OpenRouter tier allows about 50 requests per day for the whole account; the reset is assumed at 00:00 UTC.',
    '- `.eval-ledger.json` (gitignored) counts every attempt of the eval and of `check:model --ping`. A run is refused when it would pass 48 calls that day (`--force` overrides).',
    '- A rate limit stops the run after saving the report: "cap reached, rerun with --resume after 00:00 UTC".',
    '- A second paid call for an unusable answer is off unless `--retry-parse` is passed.',
    '- Calls from the hosted instance share the cap but are not in the local file.',
    '',
    '## Results',
    '',
    renderEvalMarkdown(reports, config),
  ].join('\n');
}
