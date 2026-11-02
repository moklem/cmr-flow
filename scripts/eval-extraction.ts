/**
 * Extraction eval (FND-07, SPEC §18). Runs the configured client (EXTRACTION_MODE mock or live)
 * on every fixtures/cmr-images/<stem>.jpg that has an <stem>.expected.json, parses with the same
 * parser the worker uses and prints per-field accuracy, typed vs handwritten accuracy, the
 * false-signature rate and the order-reference accuracy. Writes fixtures/eval-report.json.
 *
 *   pnpm eval:extract
 *
 * In live mode only the invented fixtures are sent (docs/PRIVACY.md). Live calls are spaced by
 * 3.5 s to stay under the free-tier limit of about 20 req/min.
 */
import 'dotenv/config';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { keyValues, type KeyValues } from '@/lib/cmr/fields';
import { toCmrFields, type Wire } from '@/lib/cmr/wire';
import { env } from '@/lib/env';
import { resolveDateTokens } from '@/lib/extraction/dates';
import { getExtractionClient } from '@/lib/extraction';
import { parseCompletion } from '@/lib/extraction/parse';

const DIR = path.resolve('fixtures', 'cmr-images');
const KEY_FIELDS = [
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
type KeyName = (typeof KEY_FIELDS)[number];
const HANDWRITTEN = new Set<KeyName>([
  'box24Signature',
  'box24Stamp',
  'box24Date',
  'carrierReservations',
  'consigneeReservations',
]);

type Expected = { referenceDate: string; documentType: string; wire: Wire };

const norm = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim().toLowerCase());
// An absent boolean (null) and an explicit false mean the same for scoring.
const same = (field: KeyName, a: unknown, b: unknown): boolean =>
  typeof a === 'boolean' || typeof b === 'boolean' ? (a === true) === (b === true) : norm(a) === norm(b);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Row = { stem: string; status: string; fields: Record<KeyName, boolean> | null };

async function main(): Promise<void> {
  const client = getExtractionClient();
  console.log(`Extraction eval, mode=${client.mode}${client.mode === 'live' ? `, model=${env.EXTRACTION_MODEL}` : ''}`);

  if (client.mode === 'mock') {
    console.log('NOTE: in mock mode the answers are derived from the ground truth, so 100 % only proves the pipeline. Real accuracy needs EXTRACTION_MODE=live.');
  }

  const files = (await readdir(DIR)).filter((f) => f.endsWith('.expected.json')).sort();
  const rows: Row[] = [];
  const hits: Record<KeyName, { ok: number; n: number }> = Object.fromEntries(
    KEY_FIELDS.map((k) => [k, { ok: 0, n: 0 }]),
  ) as Record<KeyName, { ok: number; n: number }>;
  let sigNegatives = 0;
  let falseSignatures = 0;
  let refN = 0;
  let refOk = 0;
  const typed = { ok: 0, n: 0 };
  const hand = { ok: 0, n: 0 };
  let first = true;

  for (const f of files) {
    const stem = f.replace('.expected.json', '');
    let bytes: Buffer;
    try {
      bytes = await readFile(path.join(DIR, `${stem}.jpg`));
    } catch {
      continue; // no image: generic sample or a mock-only scenario
    }
    const expected = JSON.parse(await readFile(path.join(DIR, f), 'utf8')) as Expected;
    const now = new Date(`${expected.referenceDate}T10:00:00Z`);
    const expectedKv = keyValues(toCmrFields(resolveDateTokens(expected.wire, now)));

    if (client.mode === 'live' && !first) await sleep(3500);
    first = false;

    let res = await client.extract({ cmrId: `eval-${stem}`, pages: [{ bytes, mime: 'image/jpeg', fileName: `${stem}.jpg` }], scenario: stem, now });
    let parsed = parseCompletion(res.raw);
    if (parsed.status === 'retry') {
      if (client.mode === 'live') await sleep(3500);
      res = await client.extract({ cmrId: `eval-${stem}`, pages: [{ bytes, mime: 'image/jpeg', fileName: `${stem}.jpg` }], scenario: stem, now });
      parsed = parseCompletion(res.raw);
    }
    if (!parsed.wire) {
      rows.push({ stem, status: `failed: ${parsed.reason}`, fields: null });
      for (const k of KEY_FIELDS) hits[k].n += 1;
      continue;
    }

    const predictedKv = keyValues(toCmrFields(parsed.wire));
    const fields = {} as Record<KeyName, boolean>;
    for (const k of KEY_FIELDS) {
      const ok = same(k, expectedKv[k].value, predictedKv[k].value);
      fields[k] = ok;
      hits[k].n += 1;
      if (ok) hits[k].ok += 1;
      const bucket = HANDWRITTEN.has(k) ? hand : typed;
      bucket.n += 1;
      if (ok) bucket.ok += 1;
    }
    if (expectedKv.box24Signature.value !== true) {
      sigNegatives += 1;
      if (predictedKv.box24Signature.value === true) falseSignatures += 1;
    }
    refN += 1;
    if (fields.dsvOrderRef) refOk += 1;
    rows.push({ stem, status: parsed.status, fields });
  }

  const pct = (ok: number, n: number) => (n === 0 ? 'n/a' : `${((100 * ok) / n).toFixed(1)} %`);
  console.table(
    rows.map((r) => ({
      fixture: r.stem,
      parse: r.status,
      keyFieldsCorrect: r.fields ? `${Object.values(r.fields).filter(Boolean).length}/${KEY_FIELDS.length}` : '0',
    })),
  );
  console.table(Object.fromEntries(KEY_FIELDS.map((k) => [k, { accuracy: pct(hits[k].ok, hits[k].n), n: hits[k].n }])));
  const allOk = Object.values(hits).reduce((a, h) => a + h.ok, 0);
  const allN = Object.values(hits).reduce((a, h) => a + h.n, 0);
  console.log(`Overall key-field accuracy: ${pct(allOk, allN)} (${allOk}/${allN})`);
  console.log(`  typed: ${pct(typed.ok, typed.n)}   handwritten: ${pct(hand.ok, hand.n)}`);
  console.log(`Order-ref accuracy: ${pct(refOk, refN)} (${refOk}/${refN})`);
  console.log(`False-signature rate (box 24 predicted present when not present): ${pct(falseSignatures, sigNegatives)} (${falseSignatures}/${sigNegatives})`);

  await writeFile(
    path.resolve('fixtures', 'eval-report.json'),
    JSON.stringify(
      {
        mode: client.mode,
        model: client.mode === 'live' ? env.EXTRACTION_MODEL : 'mock',
        overall: { ok: allOk, n: allN },
        typed,
        handwritten: hand,
        orderRef: { ok: refOk, n: refN },
        falseSignature: { count: falseSignatures, of: sigNegatives },
        perField: hits,
        rows,
      },
      null,
      2,
    ) + '\n',
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
