/**
 * Extraction eval (FND-07, SPEC §18, D-02, D-03, D-06, D-07, D-08).
 *
 * Runs the configured client on every fixtures/cmr-images/<stem>.jpg and fixtures/phone-photos/<stem>.jpg
 * that has a <stem>.expected.json, parses with the worker's parser, scores, and writes ONE report per model to
 * fixtures/eval-reports/<dir>.json after EVERY image, so no progress is lost when the free daily cap or a
 * timeout stops the run. Only invented fixtures are sent (docs/PRIVACY.md); no argument takes another directory.
 *
 *   pnpm eval:extract [--model <slug>] [--tool-choice forced|auto] [--reasoning off|low|medium|high]
 *                     [--only stem,stem] [--resume] [--record] [--gate] [--markdown] [--force] [--retry-parse]
 *
 * --resume       skip stems that already have a parsed result in the model's report
 * --record       keep the raw model body per stem in fixtures/recordings/<dir>/ (replay mode, no second request)
 * --gate         exit 1 when the safety gate fails or an image has no parsed result
 * --markdown     regenerate docs/EVAL.md from fixtures/eval-reports/*.json and exit, no call
 * --force        ignore the daily ledger margin
 * --retry-parse  spend a second call on an unusable answer (default off, it costs one of the daily requests)
 *
 * Every live call is counted in .eval-ledger.json before it is sent. Live calls are spaced by 3.5 s.
 * The key is read from the environment by the client and is never printed here.
 */
import 'dotenv/config';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { canStartRun, readLedger, recordCall, remainingToday, DAILY_LIMIT } from '@/lib/eval/ledger';
import {
  KEY_FIELDS,
  evalReportSchema,
  loadGateConfig,
  renderEvalDocument,
  safetyGate,
  scoreFixture,
  summarize,
  type EvalReport,
  type EvalRow,
  type Expected,
} from '@/lib/eval/report';

const ROOT = process.cwd();
const IMAGE_DIRS = [path.join(ROOT, 'fixtures', 'cmr-images'), path.join(ROOT, 'fixtures', 'phone-photos')] as const;
const REPORT_DIR = path.join(ROOT, 'fixtures', 'eval-reports');
const DOC_FILE = path.join(ROOT, 'docs', 'EVAL.md');
const CALL_SPACING_MS = 3500;
const CAP_MESSAGE = 'cap reached, rerun with --resume after 00:00 UTC';

export type EvalArgs = {
  model?: string;
  toolChoice?: 'forced' | 'auto';
  reasoning?: 'off' | 'low' | 'medium' | 'high';
  only?: string[];
  resume: boolean;
  record: boolean;
  gate: boolean;
  markdown: boolean;
  force: boolean;
  retryParse: boolean;
};

export function parseEvalArgs(argv: readonly string[]): EvalArgs {
  const args: EvalArgs = { resume: false, record: false, gate: false, markdown: false, force: false, retryParse: false };
  const value = (i: number, flag: string): string => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--model':
        args.model = value(i++, a);
        break;
      case '--tool-choice': {
        const v = value(i++, a);
        if (v !== 'forced' && v !== 'auto') throw new Error('--tool-choice must be forced or auto');
        args.toolChoice = v;
        break;
      }
      case '--reasoning': {
        const v = value(i++, a);
        if (v !== 'off' && v !== 'low' && v !== 'medium' && v !== 'high') throw new Error('--reasoning must be off, low, medium or high');
        args.reasoning = v;
        break;
      }
      case '--only':
        args.only = value(i++, a).split(',').map((s) => s.trim()).filter(Boolean);
        break;
      case '--resume':
        args.resume = true;
        break;
      case '--record':
        args.record = true;
        break;
      case '--gate':
        args.gate = true;
        break;
      case '--markdown':
        args.markdown = true;
        break;
      case '--force':
        args.force = true;
        break;
      case '--retry-parse':
        args.retryParse = true;
        break;
      default:
        throw new Error(`unknown argument: ${a}`);
    }
  }
  return args;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (ok: number, n: number) => (n === 0 ? 'n/a' : `${((100 * ok) / n).toFixed(1)} %`);

async function readReport(file: string): Promise<EvalReport | null> {
  try {
    return evalReportSchema.parse(JSON.parse(await readFile(file, 'utf8'))) as EvalReport;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

async function readAllReports(): Promise<EvalReport[]> {
  let names: string[] = [];
  try {
    names = (await readdir(REPORT_DIR)).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return [];
  }
  const out: EvalReport[] = [];
  for (const n of names) {
    const r = await readReport(path.join(REPORT_DIR, n));
    if (r) out.push(r);
  }
  return out;
}

async function writeMarkdown(): Promise<void> {
  const reports = await readAllReports();
  const { refGated } = loadGateConfig();
  await mkdir(path.dirname(DOC_FILE), { recursive: true });
  await writeFile(DOC_FILE, renderEvalDocument(reports, { refGated }));
  const live = reports.filter((r) => r.mode === 'live').length;
  console.log(`docs/EVAL.md written (${live} live report(s); mock and replay reports are ignored)`);
}

type Fixture = { stem: string; image: string; expectedFile: string };

async function scanFixtures(): Promise<Fixture[]> {
  const out: Fixture[] = [];
  for (const dir of IMAGE_DIRS) {
    let files: string[] = [];
    try {
      files = (await readdir(dir)).filter((f) => f.endsWith('.expected.json')).sort();
    } catch {
      continue;
    }
    for (const f of files) {
      const stem = f.replace('.expected.json', '');
      const image = path.join(dir, `${stem}.jpg`);
      try {
        await readFile(image);
      } catch {
        continue; // generic sample or a mock-only scenario without an image
      }
      out.push({ stem, image, expectedFile: path.join(dir, f) });
    }
  }
  return out;
}

async function main(): Promise<void> {
  const args = parseEvalArgs(process.argv.slice(2));
  if (args.markdown) {
    await writeMarkdown();
    return;
  }

  // The env proxy parses lazily on first access, so these must be set before anything reads it.
  if (args.model) process.env.EXTRACTION_MODEL = args.model;
  if (args.toolChoice) process.env.EXTRACTION_TOOL_CHOICE = args.toolChoice;
  if (args.reasoning) process.env.EXTRACTION_REASONING = args.reasoning;
  // An eval must measure the model it names, never a silent replay fallback.
  process.env.EXTRACTION_FALLBACK = 'none';

  const { env } = await import('@/lib/env');
  const { getExtractionClient } = await import('@/lib/extraction');
  const { ExtractionTransportError } = await import('@/lib/extraction/client');
  const { parseCompletion } = await import('@/lib/extraction/parse');
  const { recordingDirName, writeRecording } = await import('@/lib/extraction/recordings');

  const client = getExtractionClient();
  const live = client.mode === 'live';
  if (live && !env.OPENROUTER_API_KEY) {
    console.error('OPENROUTER_API_KEY is not set (put it in the gitignored .env).');
    process.exit(1);
  }

  let modelName: string;
  let reportName: string;
  if (client.mode === 'live') {
    modelName = env.EXTRACTION_MODEL ?? '';
    reportName = recordingDirName(modelName);
  } else if (client.mode === 'replay') {
    modelName = env.EXTRACTION_REPLAY_SET ?? (env.EXTRACTION_MODEL ? recordingDirName(env.EXTRACTION_MODEL) : 'default');
    reportName = `replay-${modelName}`;
  } else {
    modelName = 'mock';
    reportName = 'mock';
  }
  const toolChoice = live ? env.EXTRACTION_TOOL_CHOICE : null;
  const reasoning = live ? (env.EXTRACTION_REASONING ?? null) : null;
  const reportFile = path.join(REPORT_DIR, `${reportName}.json`);

  console.log(`Extraction eval, mode=${client.mode}${live ? `, model=${modelName}, tool choice=${toolChoice}${reasoning ? `, reasoning=${reasoning}` : ''}` : client.mode === 'replay' ? `, set=${modelName}` : ''}`);
  if (client.mode === 'mock') {
    console.log('NOTE: in mock mode the answers are derived from the ground truth, so 100 % only proves the pipeline. Real accuracy needs EXTRACTION_MODE=live.');
  }

  const all = await scanFixtures();
  const knownStems = new Set(all.map((f) => f.stem));
  if (args.only) {
    const unknown = args.only.filter((s) => !knownStems.has(s));
    if (unknown.length > 0) {
      console.error(`--only names no fixture with an image and expected file: ${unknown.join(', ')}`);
      process.exit(1);
    }
  }
  const selected = args.only ? all.filter((f) => args.only?.includes(f.stem)) : all;

  // Start from the existing report when resuming or when only a subset runs and the settings match.
  const existing = await readReport(reportFile);
  const sameSettings = existing !== null && existing.model === modelName && existing.toolChoice === toolChoice && existing.reasoning === reasoning && existing.mode === client.mode;
  if (existing && (args.resume || args.only) && !sameSettings) {
    console.error(`The existing report ${path.relative(ROOT, reportFile)} was made with other settings (tool choice, reasoning or mode). Run the full set without --resume/--only to start it afresh.`);
    process.exit(1);
  }
  const base = existing && sameSettings && (args.resume || args.only) ? existing : null;
  const rows = new Map<string, EvalRow>((base?.rows ?? []).filter((r) => knownStems.has(r.stem)).map((r) => [r.stem, r]));
  let calls = base?.calls ?? 0;
  const startedAt = base?.recordedAt ?? new Date().toISOString();

  const todo = selected.filter((f) => !(args.resume && rows.get(f.stem)?.parsed));
  const planned = todo.length;
  if (live) {
    const { count } = readLedger();
    console.log(`Planned calls: ${planned}. Ledger today (UTC): ${count} of ${DAILY_LIMIT}, remaining ${remainingToday()}.`);
    if (planned > 0 && !canStartRun(planned) && !args.force) {
      console.error(`Refusing to start: ${count} + ${planned} would pass ${DAILY_LIMIT - 2} calls today. Run fewer images (--only, --resume) or use --force.`);
      process.exit(1);
    }
  } else {
    console.log(`Planned images: ${planned} (no ledger entry in ${client.mode} mode)`);
  }

  const save = async (): Promise<EvalReport> => {
    const ordered = selected.map((f) => rows.get(f.stem)).filter((r): r is EvalRow => r !== undefined);
    const report: EvalReport = {
      mode: client.mode,
      model: modelName,
      toolChoice,
      reasoning,
      recordedAt: startedAt,
      calls,
      latenciesMs: ordered.flatMap((r) => (r.parsed && r.latencyMs !== null ? [r.latencyMs] : [])),
      rows: [...rows.values()].sort((a, b) => a.stem.localeCompare(b.stem)),
    };
    await mkdir(REPORT_DIR, { recursive: true });
    await writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`);
    return report;
  };

  let lastCallAt = 0;
  let stoppedByCap = false;
  const callOnce = async (f: Fixture, bytes: Buffer, now: Date) => {
    if (live) {
      const wait = lastCallAt + CALL_SPACING_MS - Date.now();
      if (lastCallAt > 0 && wait > 0) await sleep(wait);
      recordCall();
      calls += 1;
      lastCallAt = Date.now();
    }
    return client.extract({ cmrId: `eval-${f.stem}`, pages: [{ bytes, mime: 'image/jpeg', fileName: `${f.stem}.jpg` }], scenario: f.stem, now });
  };

  for (const f of todo) {
    const bytes = await readFile(f.image);
    const expected = JSON.parse(await readFile(f.expectedFile, 'utf8')) as Expected;
    const now = new Date(`${expected.referenceDate}T10:00:00Z`);

    try {
      let res = await callOnce(f, bytes, now);
      let parsed = parseCompletion(res.raw);
      if (live && args.record) await recordBody(f.stem, res, bytes);
      if (parsed.status === 'retry' && args.retryParse) {
        res = await callOnce(f, bytes, now);
        parsed = parseCompletion(res.raw);
        if (live && args.record) await recordBody(f.stem, res, bytes);
      }
      const score = scoreFixture(expected, parsed.wire ?? null, now);
      rows.set(f.stem, {
        stem: f.stem,
        status: parsed.wire ? parsed.status : `failed: ${parsed.reason ?? 'unusable answer'}`,
        parsed: parsed.wire !== undefined,
        latencyMs: res.latencyMs,
        ...score,
      });
      console.log(`  ${f.stem}: ${rows.get(f.stem)?.status}, ${res.latencyMs} ms`);
    } catch (err) {
      if (err instanceof ExtractionTransportError) {
        if (err.kind === 'rate_limit') {
          console.error(`  ${f.stem}: rate limited (HTTP ${err.status ?? 429}${err.retryAfterSeconds !== undefined ? `, retry after ${err.retryAfterSeconds} s` : ''})`);
          stoppedByCap = true;
          await save();
          break;
        }
        const score = scoreFixture(expected, null, now);
        rows.set(f.stem, { stem: f.stem, status: `transport: ${err.kind}`, parsed: false, latencyMs: null, ...score });
        console.error(`  ${f.stem}: failed, kind=${err.kind} status=${err.status ?? 'none'}`);
      } else {
        await save();
        throw err;
      }
    }
    await save();
  }

  async function recordBody(stem: string, res: Awaited<ReturnType<typeof client.extract>>, bytes: Buffer): Promise<void> {
    await writeRecording(recordingDirName(modelName), stem, res.raw as object, {
      model: modelName,
      toolChoice,
      pageBytes: bytes,
      latencyMs: res.latencyMs,
      provider: res.provider,
      usage: res.usage,
    });
  }

  const report = await save();
  const summary = summarize(report.rows);
  console.table(
    report.rows.map((r) => ({
      fixture: r.stem,
      parse: r.status,
      keyFieldsCorrect: r.fields ? `${Object.values(r.fields).filter(Boolean).length}/${KEY_FIELDS.length}` : '0',
      negative: r.isNegative ? 'yes' : '',
      falseSignature: r.falseSignature ? 'YES' : '',
      orderRef: r.hasPrintedRef ? (r.refOk ? 'ok' : 'wrong') : 'n/a',
    })),
  );
  console.table(Object.fromEntries(KEY_FIELDS.map((k) => [k, { accuracy: pct(summary.perField[k].ok, summary.perField[k].n), n: summary.perField[k].n }])));
  console.log(`Overall key-field accuracy: ${pct(summary.overall.ok, summary.overall.n)} (${summary.overall.ok}/${summary.overall.n})`);
  console.log(`  typed: ${pct(summary.typed.ok, summary.typed.n)}   handwritten: ${pct(summary.handwritten.ok, summary.handwritten.n)}`);
  console.log(`Order ref, all fixtures with a printed ref (reported only): ${summary.orderRefAll.ok} of ${summary.orderRefAll.n}`);
  const sec = (v: number | null) => (v === null ? 'n/a' : (v / 1000).toFixed(1));
  console.log(`Call latency: median ${sec(summary.latency.median)} s, p95 ${sec(summary.latency.p95)} s over ${summary.latency.n} parsed calls`);

  const { refGated } = loadGateConfig();
  const gate = safetyGate(report.rows, { refGated, requireComplete: !args.only });
  console.log(
    `Safety gate: ${gate.pass ? 'PASS' : 'FAIL'}: false signatures ${gate.falseSignatures} of ${gate.negatives} negatives, gated typed order refs ${gate.refChecked - gate.refMisses} of ${gate.refChecked}`,
  );
  for (const reason of gate.reasons) console.log(`  - ${reason}`);

  await writeMarkdown();

  if (stoppedByCap) {
    console.error(`Stopped: ${CAP_MESSAGE}`);
    process.exitCode = 2;
    return;
  }
  if (args.gate && (!gate.pass || summary.failed > 0)) {
    if (summary.failed > 0) console.error(`--gate: ${summary.failed} image(s) without a parsed result`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
