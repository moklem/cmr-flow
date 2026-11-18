/**
 * Latency report (NFR-01, D-08): median and p95 of capture-to-extracted time and of the model call, from the
 * `extracted` audit events of a database.
 *
 *   pnpm report:latency [--since 2026-11-18] [--model <slug>] [--include-replay]
 *
 * Reads DATABASE_URL (the EXTERNAL URL of a hosted database works, non-local hosts get TLS as in demo-reset).
 * Read-only. Prints counts and timings only, never record content. Replayed answers (recorded model bodies)
 * and mock answers carry no real model latency, so replay events are excluded unless --include-replay.
 */
import 'dotenv/config';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { latencyStats, nfr01Verdict, type LatencyStats } from '@/lib/eval/percentile';
import { clientConfig } from './tamper-demo';

export type LatencyArgs = { since?: Date; model?: string; includeReplay: boolean };

export function parseLatencyArgs(argv: readonly string[]): LatencyArgs {
  const args: LatencyArgs = { includeReplay: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--since') {
      const v = argv[++i];
      const d = v ? new Date(v) : null;
      if (!d || Number.isNaN(d.getTime())) throw new Error('--since needs an ISO date such as 2026-11-18');
      args.since = d;
    } else if (a === '--model') {
      const v = argv[++i];
      if (!v) throw new Error('--model needs a value');
      args.model = v;
    } else if (a === '--include-replay') {
      args.includeReplay = true;
    } else {
      throw new Error(`unknown argument: ${a}`);
    }
  }
  return args;
}

type Row = { captureToExtractedMs: number; modelMs: number | null };

const fmt = (ms: number | null): string => (ms === null ? 'n/a' : `${(ms / 1000).toFixed(1)} s`);
const yn = (v: boolean | null): string => (v === null ? 'n/a' : v ? 'yes' : 'no');

function print(label: string, stats: LatencyStats): void {
  console.log(`${label}: n=${stats.n}, median ${fmt(stats.median)}, p95 ${fmt(stats.p95)}`);
  const v = nfr01Verdict(stats);
  console.log(`  NFR-01 median under 30 s: ${yn(v.median)}, p95 under 60 s: ${yn(v.p95)}`);
}

async function main(): Promise<void> {
  const args = parseLatencyArgs(process.argv.slice(2));
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');

  const client = new pg.Client(clientConfig(url));
  await client.connect();
  try {
    const params: unknown[] = [];
    const where = [`e."type" = 'extracted'`];
    if (!args.includeReplay) where.push(`(e."payload"->>'replay') IS NULL`);
    if (args.since) {
      params.push(args.since.toISOString());
      where.push(`e."at" >= $${params.length}`);
    }
    if (args.model) {
      params.push(args.model);
      where.push(`e."payload"->>'model' = $${params.length}`);
    }
    const res = await client.query<{ capture_ms: string; model_ms: string | null }>(
      `SELECT (EXTRACT(EPOCH FROM (e."at" - r."capturedAt")) * 1000)::float8 AS capture_ms,
              (e."payload"->>'latencyMs')::float8 AS model_ms
         FROM "AuditEvent" e JOIN "CmrRecord" r ON r."id" = e."cmrId"
        WHERE ${where.join(' AND ')}`,
      params,
    );
    const rows: Row[] = res.rows.map((r) => ({
      captureToExtractedMs: Number(r.capture_ms),
      modelMs: r.model_ms === null ? null : Number(r.model_ms),
    }));
    console.log(`Extracted events: ${rows.length}${args.since ? ` since ${args.since.toISOString()}` : ''}${args.model ? ` for model ${args.model}` : ''}${args.includeReplay ? ' (replay included)' : ''}`);
    print('Capture to extracted', latencyStats(rows.map((r) => r.captureToExtractedMs)));
    print('Model call', latencyStats(rows.flatMap((r) => (r.modelMs === null ? [] : [r.modelMs]))));
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
