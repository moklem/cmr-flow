import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { dataHash } from '@/lib/audit/canonical';
import { listLeaves } from '@/lib/cmr/fields';
import { createCmr, mutate } from '@/lib/cmr/service';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { cmrFieldsSchema } from '@/lib/cmr/schema';
import { createPrismaClient } from '@/lib/db';
import type { ExtractionClient } from '@/lib/extraction/client';
import { MockExtractionClient } from '@/lib/extraction/mock';
import { runExtraction } from '@/lib/extraction/pipeline';
import { getBoss } from '@/lib/jobs/boss';
import { extractHandler } from '@/lib/jobs/handlers/extract';
import { startWorkers } from '@/lib/jobs/start';
import { GET as GET_STATUS } from '@/app/api/internal/captures/[statusToken]/route';
import { GET as GET_FILE } from '@/app/api/internal/files/[token]/[fileId]/route';
import type { PipelineState } from '@/generated/prisma/enums';
import { captureInput, page } from './helpers';

const url = process.env.TEST_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_test';
// The pipeline, the kernel and the routes use the lazy singletons, which read DATABASE_URL / env.
process.env.DATABASE_URL = url;
process.env.MOCK_LATENCY_MS = '0';
process.env.EXTRACTION_MODE = 'mock';
const db = createPrismaClient(url, 10);

const client = new MockExtractionClient();

async function capture(scenario: string) {
  const { record } = await createCmr(
    captureInput({ pages: [page(1), page(2)], meta: { qualityOverrides: [], mockScenario: scenario } }),
    { db },
  );
  return record;
}

async function events(cmrId: string) {
  return db.auditEvent.findMany({ where: { cmrId }, orderBy: { seq: 'asc' } });
}

beforeAll(async () => {
  await getBoss();
});

afterAll(async () => {
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('runExtraction (mock client)', () => {
  it('writes version 1, the extracted event and the projection, and the chain verifies', async () => {
    const rec = await capture('pod-clean-100002');
    const states: PipelineState[] = [];
    const out = await runExtraction(rec.id, { client, onState: (s) => states.push(s) });
    expect(out.outcome).toBe('done');
    expect(states).toEqual(['READING', 'CHECKING', 'DONE']);

    const row = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
    expect(row.pipelineState).toBe('DONE');
    // Matching, flags and the decision belong to plan 01-08 (decide-scenarios.test.ts); orders and
    // earlier records in this shared database decide the outcome here, so only the plumbing is pinned.
    expect(['NEEDS_REVIEW', 'APPROVED']).toContain(row.reviewStatus);
    expect(row.orderRef).toBe('DSV-RD-2026-100002');
    expect(row.consigneeName).toBe('Wartha Hurtownia Test Sp. z o.o.');
    expect(row.deliveryCity).toBe('Poznań');
    expect(row.currentVersion).toBe(1);

    const extraction = row.extraction as {
      raw: unknown;
      model: string;
      usage: unknown;
      latencyMs: number;
      parse: { status: string };
    };
    expect(extraction.model).toBe('mock/pod-clean-100002');
    expect(extraction.raw).toBeTruthy();
    expect(extraction.usage).toBeTruthy();
    expect(typeof extraction.latencyMs).toBe('number');
    expect(extraction.parse.status).toBe('ok');

    const versions = await db.cmrVersion.findMany({ where: { cmrId: rec.id } });
    expect(versions).toHaveLength(1);
    expect(versions[0]?.versionNo).toBe(1);
    expect(versions[0]?.reason).toBe('extracted');
    expect(cmrFieldsSchema.safeParse(versions[0]?.data).success).toBe(true);

    const evs = await events(rec.id);
    expect(evs.map((e) => e.type).slice(0, 3)).toEqual(['captured', 'extracted', 'matched']);
    const payload = evs[1]?.payload as Record<string, unknown>;
    expect(evs[1]?.seq).toBe(2);
    expect(payload.model).toBe('mock/pod-clean-100002');
    expect(payload.parseStatus).toBe('ok');
    expect(typeof payload.latencyMs).toBe('number');
    expect(payload.rawSha256).toBe(dataHash(extraction.raw));
    expect(evs[1]?.eventKey).toBe('extracted:' + rec.id);

    const verdict = await verifyRecord(rec.id, db);
    expect(verdict.valid).toBe(true);
  });

  it('a second and a concurrent run are replays: still exactly one version and one extracted event', async () => {
    const rec = await capture('pod-clean-100002');
    const results = await Promise.all([
      runExtraction(rec.id, { client }),
      runExtraction(rec.id, { client }),
      runExtraction(rec.id, { client }),
    ]);
    expect(results.filter((r) => r.outcome === 'done')).toHaveLength(1);
    expect((await runExtraction(rec.id, { client })).outcome).toBe('skipped');
    expect(await db.cmrVersion.count({ where: { cmrId: rec.id } })).toBe(1);
    expect((await events(rec.id)).filter((e) => e.type === 'extracted')).toHaveLength(1);
    expect((await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } })).pipelineState).toBe('DONE');
    expect((await verifyRecord(rec.id, db)).valid).toBe(true);
  });

  it('partial output keeps valid keys, records droppedKeys and caps every confidence at 0.5 (D-04)', async () => {
    const rec = await capture('partial');
    const out = await runExtraction(rec.id, { client });
    expect(out.outcome).toBe('done');
    expect(out.parseStatus).toBe('partial');

    const row = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
    expect((row.extraction as { parse: { status: string } }).parse.status).toBe('partial');
    expect(row.orderRef).toBe('DSV-RD-2026-100002');

    const ev = (await events(rec.id)).find((e) => e.type === 'extracted');
    expect((ev?.payload as { droppedKeys: string[] }).droppedKeys.sort()).toEqual(['senderName', 'tractorPlate']);

    const version = await db.cmrVersion.findFirstOrThrow({ where: { cmrId: rec.id, versionNo: 1 } });
    const leaves = listLeaves(cmrFieldsSchema.parse(version.data));
    expect(leaves.length).toBeGreaterThan(30);
    for (const l of leaves) expect(l.field.confidence, l.path).toBeLessThanOrEqual(0.5);
    // the salvaged value is still there, only its confidence is capped
    expect(leaves.find((l) => l.path === 'otherIndications.dsvOrderRef')?.field.value).toBe('DSV-RD-2026-100002');
    expect(leaves.find((l) => l.path === 'sender.name')?.field.value).toBeNull();
  });

  it('unusable output (bad-json) is retried once, then EXTRACTION_FAILED in review', async () => {
    const rec = await capture('bad-json');
    let calls = 0;
    const counting: ExtractionClient = {
      mode: 'mock',
      extract: (req) => {
        calls += 1;
        return client.extract(req);
      },
    };
    const states: PipelineState[] = [];
    const out = await runExtraction(rec.id, { client: counting, onState: (s) => states.push(s) });
    expect(out.outcome).toBe('failed');
    expect(calls).toBe(2);
    expect(states).toEqual(['READING', 'FAILED']);

    const row = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
    expect(row.pipelineState).toBe('FAILED');
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(row.flagCodes).toEqual(['EXTRACTION_FAILED']);
    expect((row.flags as { code: string; severity: string }[])[0]).toMatchObject({
      code: 'EXTRACTION_FAILED',
      severity: 'block',
    });
    expect(row.currentVersion).toBe(0);
    const evs = await events(rec.id);
    expect(evs.map((e) => e.type)).toEqual(['captured', 'flag_added']);
    expect((await verifyRecord(rec.id, db)).valid).toBe(true);
  });

  it.each(['no-tool-call', 'length'])('scenario %s also ends in EXTRACTION_FAILED', async (scenario) => {
    const rec = await capture(scenario);
    expect((await runExtraction(rec.id, { client })).outcome).toBe('failed');
    expect((await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } })).flagCodes).toEqual(['EXTRACTION_FAILED']);
  });

  it('generic scenario (unknown file name) lands in NEEDS_REVIEW without an order ref', async () => {
    const rec = await capture('does-not-exist');
    await runExtraction(rec.id, { client });
    const row = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(row.orderRef).toBeNull();
    expect(row.consigneeName).toBe('Seehof Gastro Test GmbH');
  });

  it('performs no database transaction while the model is called (T-01-36)', async () => {
    const rec = await capture('pod-clean-100002');
    const locks: number[] = [];
    const probing: ExtractionClient = {
      mode: 'mock',
      extract: async (req) => {
        // If a transaction held the CmrRecord row lock during the model call, NOWAIT would fail.
        locks.push(
          await db.$transaction(async (tx) => {
            const rows = await tx.$queryRaw<{ id: string }[]>`
              SELECT id FROM "CmrRecord" WHERE id = ${rec.id} FOR UPDATE NOWAIT`;
            return rows.length;
          }),
        );
        return client.extract(req);
      },
    };
    expect((await runExtraction(rec.id, { client: probing })).outcome).toBe('done');
    expect(locks).toEqual([1]);
  });
});

describe('kernel: projection-only plans', () => {
  const SYSTEM = { kind: 'system' as const, label: 'system' };
  it('a projection-only plan writes no event, but a version plan without events is still rejected', async () => {
    const rec = await capture('pod-clean-100002');
    const res = await mutate(rec.id, SYSTEM, () => ({ events: [], projection: { pipelineState: 'READING' } }));
    expect(res.headSeq).toBe(1);
    expect((await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } })).pipelineState).toBe('READING');
    expect(await events(rec.id)).toHaveLength(1);
    await expect(
      mutate(rec.id, SYSTEM, () => ({ events: [], version: { data: { x: 1 }, reason: 'extracted' } })),
    ).rejects.toThrow('at least one event');
    expect(await db.cmrVersion.count({ where: { cmrId: rec.id } })).toBe(0);
  });
});

describe('extract handler', () => {
  const job = (cmrId: string, retryCount: number) =>
    ({ id: 'j1', name: 'extract', data: { cmrId }, retryCount, signal: new AbortController().signal }) as never;

  it('rethrows a transport error while retries remain, and writes EXTRACTION_FAILED on the last attempt', async () => {
    const rec = await capture('pod-clean-100002');
    const spy = vi.spyOn(MockExtractionClient.prototype, 'extract').mockRejectedValue(new Error('network down'));
    try {
      await expect(extractHandler([job(rec.id, 0)])).rejects.toThrow('network down');
      expect((await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } })).reviewStatus).toBe('PROCESSING');

      await expect(extractHandler([job(rec.id, 1)])).resolves.toBeUndefined();
      const row = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
      expect(row.reviewStatus).toBe('NEEDS_REVIEW');
      expect(row.pipelineState).toBe('FAILED');
      expect(row.flagCodes).toEqual(['EXTRACTION_FAILED']);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('status endpoint (FR-B-16)', () => {
  const call = (token: string) =>
    GET_STATUS(new Request('http://localhost/api/internal/captures/' + token), {
      params: Promise.resolve({ statusToken: token }),
    });

  it('returns the poll payload with original page URLs after extraction', async () => {
    const rec = await capture('pod-clean-100002');
    const before = await call(rec.statusToken);
    expect(before.status).toBe(200);
    expect(before.headers.get('cache-control')).toBe('no-store');
    const early = (await before.json()) as { pipelineState: string; keyFields: unknown; reviewStatus: string };
    expect(early.reviewStatus).toBe('PROCESSING');
    expect(early.pipelineState).toBe('RECEIVED');
    expect(early.keyFields).toBeNull();

    await runExtraction(rec.id, { client });
    const res = await call(rec.statusToken);
    const body = (await res.json()) as {
      publicId: string;
      pipelineState: string;
      reviewStatus: string;
      moment: string;
      keyFields: { dsvOrderRef: { value: string }; box24Signature: { value: boolean } };
      flags: unknown[];
      pages: { fileId: string; page: number; mime: string; url: string }[];
      confirmed: boolean;
      viewUrl: string;
      rescanUrl: string;
      match: { status: string };
    };
    expect(body.publicId).toBe(rec.publicId);
    expect(body.pipelineState).toBe('DONE');
    expect(['NEEDS_REVIEW', 'APPROVED']).toContain(body.reviewStatus);
    expect(body.moment).toBe('delivery_pod');
    expect(body.keyFields.dsvOrderRef.value).toBe('DSV-RD-2026-100002');
    expect(body.keyFields.box24Signature.value).toBe(true);
    expect(Array.isArray(body.flags)).toBe(true);
    expect(body.confirmed).toBe(false);
    expect(body.viewUrl).toBe('/v/' + rec.viewToken);
    expect(body.rescanUrl).toBe('/s/test-link?moment=delivery_pod');
    expect(['MATCHED', 'UNMATCHED']).toContain(body.match.status);
    expect(JSON.stringify(body)).not.toContain('Test Driver'); // no actor names (T-01-38)

    expect(body.pages.map((p) => p.page)).toEqual([1, 2]);
    for (const p of body.pages) {
      expect(p.url).toBe(`/api/internal/files/${rec.viewToken}/${p.fileId}`);
      expect(p.mime).toBe('image/jpeg');
    }

    // the URL serves the original bytes through the 01-03 files route
    const first = body.pages[0]!;
    const fileRes = await GET_FILE(new Request('http://localhost' + first.url), {
      params: Promise.resolve({ token: rec.viewToken, fileId: first.fileId }),
    });
    expect(fileRes.status).toBe(200);
    expect(new Uint8Array(await fileRes.arrayBuffer())).toEqual(page(1).bytes);
  });

  it('answers 404 for an unknown token and does not accept the publicId as a key', async () => {
    const rec = await capture('pod-clean-100002');
    expect((await call('no-such-token')).status).toBe(404);
    expect((await call(rec.publicId)).status).toBe(404);
  });
});

describe('worker end to end', () => {
  it('a started worker reads an uploaded record without any manual call', async () => {
    await startWorkers();
    const rec = await capture('pod-clean-100002');
    const deadline = Date.now() + 40_000;
    let state = 'RECEIVED';
    while (Date.now() < deadline) {
      state = (await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } })).pipelineState;
      if (state === 'DONE' || state === 'FAILED') break;
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(state).toBe('DONE');
    expect((await verifyRecord(rec.id, db)).valid).toBe(true);
    expect(await db.cmrVersion.count({ where: { cmrId: rec.id } })).toBe(1);
  });
});
