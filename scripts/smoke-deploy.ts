/**
 * Hosted smoke check: one capture through the real HTTP API of a deployed (or local) instance.
 *
 *   SMOKE_BASE_URL=https://cmr-flow.onrender.com SMOKE_CAPTURE_TOKEN=<demo dock token> pnpm tsx scripts/smoke-deploy.ts
 *
 * Steps: health (retries through a cold start), upload (with a driver attestation), extraction DONE, NEEDS_REVIEW (every read
 * record waits for a clerk; there is no phone confirm step), verify page. It uses the mock
 * scenario `generic`, not `pod-clean-100002`, so repeated runs never create duplicates of the demo POD.
 * Then GET /api/v1/openapi.json (public) and, when SMOKE_API_KEY is set, an authenticated order read (200) and the
 * same read without a key (401, standard error shape).
 * Each run leaves one record behind (reset with db:reset-demo).
 * The instance must run EXTRACTION_MODE=mock (the scenario header is ignored in live mode).
 */
import 'dotenv/config';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HEALTH_RETRY_MS = 90_000;
const EXTRACTION_TIMEOUT_MS = 60_000;
const UPLOAD_TIMEOUT_MS = 90_000;

type Row = { step: string; ok: boolean | null; detail: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A demo capture link is either the bare token or the full /s/<token> URL; accept both. */
export function tokenOf(value: string): string {
  const m = value.trim().match(/\/s\/([^/?#\s]+)/);
  return m ? m[1]! : value.trim();
}

async function waitForHealth(base: string): Promise<string> {
  const deadline = Date.now() + HEALTH_RETRY_MS;
  let last = 'no response';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(15_000), cache: 'no-store' });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; workers?: boolean; mode?: string } | null;
      if (res.ok && body?.ok && body.workers === true) return `workers running, mode ${body.mode ?? '?'}`;
      last = `HTTP ${res.status} ${body ? JSON.stringify(body) : ''}`.trim();
    } catch (err) {
      last = err instanceof Error ? err.message : String(err);
    }
    await sleep(3000);
  }
  throw new Error(`health not ready after ${HEALTH_RETRY_MS / 1000} s (${last})`);
}

async function main(): Promise<void> {
  const base = (process.env.SMOKE_BASE_URL ?? process.argv[2] ?? '').replace(/\/+$/, '');
  const token = tokenOf(process.env.SMOKE_CAPTURE_TOKEN ?? process.argv[3] ?? '');
  if (!base || !token) {
    console.error('Usage: SMOKE_BASE_URL=<origin> SMOKE_CAPTURE_TOKEN=<token or /s/ URL> pnpm tsx scripts/smoke-deploy.ts');
    process.exit(2);
  }

  const rows: Row[] = [];
  const apiKey = (process.env.SMOKE_API_KEY ?? '').trim();
  const steps = ['health', 'upload', 'extraction DONE', 'NEEDS_REVIEW', 'verify page', 'openapi.json'];
  if (apiKey) steps.push('API read with key', 'API without key');
  let failed = false;

  const run = async (step: string, fn: () => Promise<string>) => {
    if (failed) return;
    try {
      rows.push({ step, ok: true, detail: await fn() });
    } catch (err) {
      failed = true;
      rows.push({ step, ok: false, detail: err instanceof Error ? err.message : String(err) });
    }
  };

  const here = path.dirname(fileURLToPath(import.meta.url));
  const fixture = path.join(here, '..', 'fixtures', 'cmr-images', 'pod-clean-100002.jpg');
  const actor = { name: 'Smoke Test', deviceId: `smoke-${randomUUID().slice(0, 8)}`, locale: 'en' as const };
  let statusToken = '';
  let viewUrl = '';

  await run(steps[0]!, () => waitForHealth(base));

  await run(steps[1]!, async () => {
    const bytes = await readFile(fixture);
    const form = new FormData();
    form.set('captureKey', randomUUID());
    form.set('captureToken', token);
    form.set('moment', 'delivery_pod');
    form.set('actorName', actor.name);
    form.set('deviceId', actor.deviceId);
    form.set('locale', actor.locale);
    // The driver attestation (SPEC 24.5) is required by the API: readable and signed, for this moment.
    form.set('attestation', JSON.stringify({ qualityOk: true, signed: true, moment: 'delivery_pod', at: new Date().toISOString() }));
    form.append('pageSha256', createHash('sha256').update(bytes).digest('hex'));
    form.append('pages', new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }), 'pod-clean-100002.jpg');
    const res = await fetch(`${base}/api/internal/captures`, {
      method: 'POST',
      headers: { 'x-mock-scenario': 'generic', 'x-capture-token': token },
      body: form,
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => null)) as {
      publicId?: string;
      statusToken?: string;
      viewUrl?: string;
      error?: { code?: string; message?: string };
    } | null;
    if (res.status !== 201 || !body?.statusToken || !body.viewUrl) {
      throw new Error(`HTTP ${res.status} ${body?.error?.code ?? ''} ${body?.error?.message ?? ''}`.trim());
    }
    statusToken = body.statusToken;
    viewUrl = body.viewUrl;
    return `receipt ${body.publicId}`;
  });

  await run(steps[2]!, async () => {
    const deadline = Date.now() + EXTRACTION_TIMEOUT_MS;
    let state = 'unknown';
    while (Date.now() < deadline) {
      const res = await fetch(`${base}/api/internal/captures/${statusToken}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const doc = (await res.json()) as { pipelineState?: string; reviewStatus?: string };
        state = doc.pipelineState ?? 'unknown';
        if (state === 'DONE') return `review status ${doc.reviewStatus}`;
        if (state === 'FAILED') throw new Error('pipeline state FAILED');
      } else {
        state = `HTTP ${res.status}`;
      }
      await sleep(1000);
    }
    throw new Error(`still ${state} after ${EXTRACTION_TIMEOUT_MS / 1000} s`);
  });

  await run(steps[3]!, async () => {
    const res = await fetch(`${base}/api/internal/captures/${statusToken}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const doc = (await res.json()) as { reviewStatus?: string };
    if (doc.reviewStatus !== 'NEEDS_REVIEW') {
      throw new Error(`review status ${doc.reviewStatus ?? 'unknown'}, expected NEEDS_REVIEW`);
    }
    return 'waiting for a clerk';
  });

  await run(steps[4]!, async () => {
    const res = await fetch(`${base}${viewUrl}`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
    const html = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (!html.includes('Integrity check passed')) {
      throw new Error('"Integrity check passed" not found on the verify page');
    }
    return viewUrl;
  });

  // Phase 2: the OpenAPI document is public; the order read needs the demo key (SMOKE_API_KEY).
  await run(steps[5]!, async () => {
    const res = await fetch(`${base}/api/v1/openapi.json`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const doc = (await res.json()) as { openapi?: string };
    if (typeof doc.openapi !== 'string' || !doc.openapi.startsWith('3.1')) {
      throw new Error(`openapi is ${String(doc.openapi)}, expected 3.1.x`);
    }
    return `OpenAPI ${doc.openapi}`;
  });

  if (apiKey) {
    const orderUrl = `${base}/api/v1/orders/DSV-RD-2026-100001`;
    await run('API read with key', async () => {
      const res = await fetch(orderUrl, {
        headers: { Authorization: `Bearer ${apiKey}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status !== 200) throw new Error(`HTTP ${res.status}, expected 200`);
      const doc = (await res.json()) as { dsvOrderId?: string; podStatus?: string };
      if (doc.dsvOrderId !== 'DSV-RD-2026-100001') throw new Error('unexpected order body');
      return `podStatus ${doc.podStatus ?? '?'}`;
    });
    await run('API without key', async () => {
      const res = await fetch(orderUrl, { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
      const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
      if (res.status !== 401) throw new Error(`HTTP ${res.status}, expected 401`);
      if (body?.error?.code !== 'UNAUTHENTICATED' || typeof body.error.message !== 'string') {
        throw new Error('401 without the standard error shape');
      }
      return 'UNAUTHENTICATED';
    });
  }

  for (const s of steps) if (!rows.some((r) => r.step === s)) rows.push({ step: s, ok: null, detail: 'skipped' });

  console.log(`\nSmoke check against ${base}`);
  for (const r of rows) {
    console.log(`${r.ok === true ? 'PASS' : r.ok === false ? 'FAIL' : 'SKIP'}  ${r.step.padEnd(16)} ${r.detail}`);
  }
  if (failed) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
