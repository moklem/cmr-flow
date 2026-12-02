/**
 * Load test of the capture endpoint (quick task 261202-pit): "what if 30 people scan the QR code and
 * press Send at the same moment?". It sends N uploads at once, each with its own unique JPEG of about
 * 1 MB (like a pre-processed phone photo), then polls the status of every record until the pipeline is
 * done and prints status codes, latencies and the end state.
 *
 *   pnpm load:capture -- --token <capture token or /s/<token> URL> [--url http://localhost:3000]
 *                        [--count 30] [--concurrency 30] [--timeout 180]
 *
 * It WRITES records. A non-local --url needs --allow-remote, and every record it creates stays until the
 * demo reset (Admin, Demo reset). Run it against the hosted instance only when you want exactly that.
 * Uploads come from one IP, so the per-IP limits apply: raise RATE_LIMIT_MULTIPLIER on the server for
 * more than 30 uploads a minute.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { sha256Hex } from '@/lib/audit/canonical';

type Args = { url: string; token: string; count: number; concurrency: number; timeoutS: number; allowRemote: boolean };

function parseArgs(argv: string[]): Args {
  const get = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const rawToken = get('token') ?? process.env.SMOKE_CAPTURE_TOKEN ?? '';
  const token = rawToken.split('/s/').pop()!.split(/[?#]/)[0]!.trim();
  if (!token) throw new Error('--token <capture token or /s/<token> URL> is required (or SMOKE_CAPTURE_TOKEN)');
  const count = Number(get('count') ?? 30);
  return {
    url: (get('url') ?? process.env.SMOKE_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    token,
    count,
    concurrency: Number(get('concurrency') ?? count),
    timeoutS: Number(get('timeout') ?? 180),
    allowRemote: argv.includes('--allow-remote'),
  };
}

const isLocal = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(url);

/** A unique ~1 MB JPEG: grey noise at phone-photo size, different for every call. */
async function uniqueJpeg(seed: number): Promise<Uint8Array> {
  const w = 1240;
  const h = 1754;
  const raw = Buffer.alloc(w * h);
  let a = (seed * 2654435761) >>> 0;
  for (let i = 0; i < raw.length; i++) {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    raw[i] = 150 + ((a >>> 24) % 60);
  }
  const jpeg = await sharp(raw, { raw: { width: w, height: h, channels: 1 } }).jpeg({ quality: 60 }).toBuffer();
  return new Uint8Array(jpeg);
}

type Upload = { n: number; status: number; ms: number; statusToken?: string; error?: string; bytes: number };

async function upload(args: Args, n: number): Promise<Upload> {
  const bytes = await uniqueJpeg(n + Date.now());
  const form = new FormData();
  form.set('captureKey', randomUUID());
  form.set('moment', 'delivery_pod');
  form.set('actorName', `Load test ${n}`);
  form.set('deviceId', `loadtest-${n}`);
  form.set('locale', 'en');
  form.append('pageSha256', sha256Hex(bytes));
  form.set('qualityOverrides', '[]');
  form.set('attestation', JSON.stringify({ qualityOk: true, signed: true, moment: 'delivery_pod', at: new Date().toISOString() }));
  form.append('pages', new Blob([bytes as BlobPart], { type: 'image/jpeg' }), `loadtest-${n}.jpg`);
  const started = Date.now();
  try {
    const res = await fetch(`${args.url}/api/internal/captures`, {
      method: 'POST',
      headers: { 'x-capture-token': args.token },
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
    const ms = Date.now() - started;
    if (!res.ok) return { n, status: res.status, ms, bytes: bytes.length, error: (await res.text()).slice(0, 120) };
    const body = (await res.json()) as { statusToken: string };
    return { n, status: res.status, ms, statusToken: body.statusToken, bytes: bytes.length };
  } catch (err) {
    return { n, status: 0, ms: Date.now() - started, bytes: bytes.length, error: err instanceof Error ? err.message : String(err) };
  }
}

async function pool<T>(count: number, concurrency: number, fn: (n: number) => Promise<T>): Promise<T[]> {
  const out: T[] = new Array(count);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, count) }, async () => {
      while (next < count) {
        const n = next++;
        out[n] = await fn(n + 1);
      }
    }),
  );
  return out;
}

const pct = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((xs.length * p) / 100))]! : 0);

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!isLocal(args.url) && !args.allowRemote) {
    throw new Error(`${args.url} is not local: this test writes records. Add --allow-remote if you mean it.`);
  }
  console.log(`Sending ${args.count} uploads (${args.concurrency} at once) to ${args.url} ...`);
  const t0 = Date.now();
  const results = await pool(args.count, args.concurrency, (n) => upload(args, n));
  const sendMs = Date.now() - t0;

  const byStatus = new Map<number, number>();
  for (const r of results) byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + 1);
  const ok = results.filter((r) => r.status === 201 || r.status === 200);
  const lat = ok.map((r) => r.ms);
  console.log(`\nUpload responses after ${(sendMs / 1000).toFixed(1)} s:`);
  for (const [s, c] of [...byStatus].sort((a, b) => a[0] - b[0])) console.log(`  HTTP ${s || 'network error'}: ${c}`);
  console.log(`  latency of accepted uploads: median ${pct(lat, 50)} ms, p95 ${pct(lat, 95)} ms, max ${Math.max(0, ...lat)} ms`);
  for (const r of results.filter((x) => x.error).slice(0, 5)) console.log(`  #${r.n}: ${r.error}`);

  // Poll every accepted record, a few at a time, until the pipeline is DONE or FAILED.
  const pending = new Map(ok.map((r) => [r.n, r.statusToken!]));
  const final = new Map<string, number>();
  const deadline = Date.now() + args.timeoutS * 1000;
  while (pending.size > 0 && Date.now() < deadline) {
    await Promise.all(
      [...pending].map(async ([n, token]) => {
        try {
          const res = await fetch(`${args.url}/api/internal/captures/${token}`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
          if (!res.ok) return;
          const s = (await res.json()) as { pipelineState: string; reviewStatus: string };
          if (s.pipelineState === 'DONE' || s.pipelineState === 'FAILED') {
            pending.delete(n);
            const key = `${s.pipelineState} / ${s.reviewStatus}`;
            final.set(key, (final.get(key) ?? 0) + 1);
          }
        } catch {
          /* try again next round */
        }
      }),
    );
    if (pending.size > 0) await new Promise((r) => setTimeout(r, 2000));
  }
  console.log(`\nEnd state after ${((Date.now() - t0) / 1000).toFixed(1)} s (all uploads sent, then read by the worker):`);
  for (const [k, c] of [...final].sort()) console.log(`  ${k}: ${c}`);
  if (pending.size > 0) console.log(`  still processing after ${args.timeoutS} s: ${pending.size}`);
  const bad = results.length - ok.length + pending.size;
  console.log(bad === 0 ? '\nOK: every upload was accepted and processed.' : `\nPROBLEM: ${bad} of ${args.count} did not complete.`);
  process.exit(bad === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
