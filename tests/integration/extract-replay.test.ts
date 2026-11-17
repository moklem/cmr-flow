import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '@/lib/audit/canonical';
import { createCmr } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import { ExtractionTransportError } from '@/lib/extraction/client';
import { runExtraction } from '@/lib/extraction/pipeline';
import { ReplayExtractionClient } from '@/lib/extraction/replay';
import { getBoss } from '@/lib/jobs/boss';
import { extractHandler } from '@/lib/jobs/handlers/extract';
import { captureInput, page, testAttestation } from './helpers';
import type { Job } from 'pg-boss';

// D-07 / T-03-28: the pipeline run through the replay client from a small committed test set.
const url = process.env.TEST_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_test';
process.env.DATABASE_URL = url;
// Replay mode needs no key; the handler test below resolves the client from this env.
process.env.EXTRACTION_MODE = 'replay';
process.env.EXTRACTION_REPLAY_SET = 'no-such-set-in-fixtures';
process.env.REPLAY_LATENCY_MS = '0';
const db = createPrismaClient(url, 10);

const ROOT = path.join(process.cwd(), 'tests', 'fixtures', 'recordings');
const replay = new ReplayExtractionClient({ root: ROOT, set: 'test-set', forcedScenario: 'pod-clean-100002', latencyMs: 0 });

async function capture(fileName: string, bytes?: Uint8Array) {
  const p = page(1);
  const { record } = await createCmr(
    captureInput({
      pages: [{ ...p, fileName, ...(bytes ? { bytes, sha256: sha256Hex(bytes) } : {}) }],
      meta: { qualityOverrides: [], attestation: testAttestation() },
    }),
    { db },
  );
  return record;
}

beforeAll(async () => {
  await getBoss();
});

afterAll(async () => {
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('runExtraction (replay client)', () => {
  it('runs the recorded body through the normal parser and marks the result as replay', async () => {
    const rec = await capture('pod-clean-100002.jpg');
    const out = await runExtraction(rec.id, { client: replay });
    expect(out.outcome).toBe('done');
    expect(out.parseStatus).toBe('ok');

    const row = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(row.currentVersion).toBe(1);
    expect(row.orderRef).toBe('DSV-RD-2026-100002');
    const extraction = row.extraction as { replay?: boolean; provider: string; model: string };
    expect(extraction.replay).toBe(true);
    expect(extraction.provider).toBe('replay:test-provider');
    expect(extraction.model).toBe('test-vendor/test-model:free');

    const ev = await db.auditEvent.findFirstOrThrow({ where: { cmrId: rec.id, type: 'extracted' } });
    const payload = ev.payload as { replay?: boolean; provider: string; model: string };
    expect(payload.replay).toBe(true);
    expect(payload.provider.startsWith('replay:')).toBe(true);
    expect(payload.model).toBe('test-vendor/test-model:free');
  });

  it('an image that matches nothing ends with EXTRACTION_FAILED and no version 1 values', async () => {
    const unknown = new ReplayExtractionClient({ root: ROOT, set: 'test-set', latencyMs: 0 });
    const rec = await capture('holiday.jpg');
    await expect(runExtraction(rec.id, { client: unknown })).rejects.toBeInstanceOf(ExtractionTransportError);

    // Through the real handler (replay mode from env, set without recordings): a miss fails at once.
    const job = { id: 'j1', data: { cmrId: rec.id }, retryCount: 0, signal: new AbortController().signal } as unknown as Job<object>;
    await extractHandler([job]);

    const row = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(row.pipelineState).toBe('FAILED');
    expect(row.flagCodes).toContain('EXTRACTION_FAILED');
    expect(row.extraction).toBeNull();
    expect(await db.cmrVersion.count({ where: { cmrId: rec.id, versionNo: 1 } })).toBe(0);
  });

  it('replays the committed recording for the real fixture bytes without a scenario', async () => {
    const bytes = new Uint8Array(await readFile(path.join(process.cwd(), 'fixtures', 'cmr-images', 'pod-clean-100002.jpg')));
    const rec = await capture('IMG_2041.jpg', bytes);
    const out = await runExtraction(rec.id, { client: new ReplayExtractionClient({ root: ROOT, set: 'test-set', latencyMs: 0 }) });
    expect(out.outcome).toBe('done');
  });
});
