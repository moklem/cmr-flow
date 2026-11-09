import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyChain } from '@/lib/audit/chain';
import { GENESIS } from '@/lib/audit/hash';
import { sha256Hex } from '@/lib/audit/canonical';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { QUEUES } from '@/lib/jobs/queues';
import { resolveActorRef } from '@/lib/cmr/actors';
import { loadChainInput, verifyRecord } from '@/lib/cmr/chain-loader';
import { createCmr, type CreateCaptureInput } from '@/lib/cmr/service';
import { testAttestation } from './helpers';

const url = process.env.TEST_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_test';
// getBoss() reads the lazy env; it must point at the test database.
process.env.DATABASE_URL = url;

// Pool larger than the 20-way fan-out (RESEARCH Pitfall 5): otherwise transactions queue and
// the test would pass for the wrong reason.
const db = createPrismaClient(url, 30);

function page(seed: number, size = 2048) {
  const bytes = new Uint8Array(size);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  for (let i = 3; i < size; i++) bytes[i] = (i * 31 + seed * 7) % 256;
  return { bytes, mime: 'image/jpeg', sha256: sha256Hex(bytes), fileName: `page-${seed}.jpg` };
}

function input(overrides: Partial<CreateCaptureInput> = {}): CreateCaptureInput {
  return {
    captureKey: randomUUID(),
    captureLinkToken: 'test-link',
    moment: 'DELIVERY_POD',
    actor: { kind: 'field_user', label: 'Test Driver', deviceId: 'dev-1', locale: 'en' },
    pages: [page(1), page(2)],
    meta: { qualityOverrides: [], attestation: testAttestation() },
    ...overrides,
  };
}

describe('createCmr kernel entry', () => {
  beforeAll(async () => {
    await getBoss();
  });

  afterAll(async () => {
    await (await getBoss()).stop({ graceful: false });
  });

  it('stores byte-identical blobs, FileRefs and the genesis captured event', async () => {
    const inp = input();
    const { created, record } = await createCmr(inp, { db });
    expect(created).toBe(true);
    expect(record.publicId).toMatch(/^CMR-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);

    const rec = await db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } });
    expect(rec.origin).toBe('PAPER');
    expect(rec.stage).toBe('CAPTURED');
    expect(rec.reviewStatus).toBe('PROCESSING');
    expect(rec.pipelineState).toBe('RECEIVED');
    expect(rec.headSeq).toBe(1);

    const files = await db.fileRef.findMany({ where: { cmrId: record.id }, orderBy: { page: 'asc' } });
    expect(files).toHaveLength(2);
    for (const [i, f] of files.entries()) {
      const src = inp.pages[i]!;
      expect(f.kind).toBe('ORIGINAL_PAGE');
      expect(f.page).toBe(i + 1);
      expect(f.sha256).toBe(sha256Hex(src.bytes));
      expect(f.bytes).toBe(src.bytes.length);
      const blob = await db.blob.findUniqueOrThrow({ where: { id: f.blobId } });
      expect(Buffer.compare(Buffer.from(blob.data), Buffer.from(src.bytes))).toBe(0);
    }

    const events = await db.auditEvent.findMany({ where: { cmrId: record.id } });
    expect(events).toHaveLength(1);
    const ev = events[0]!;
    expect(ev.seq).toBe(1);
    expect(ev.type).toBe('captured');
    expect(ev.prevHash).toBe(GENESIS);
    expect(rec.headHash).toBe(ev.hash);
    expect(ev.payload).toEqual({
      moment: 'DELIVERY_POD',
      pages: files.map((f) => ({ page: f.page, sha256: f.sha256, bytes: f.bytes, mime: 'image/jpeg' })),
      qualityOverrides: [],
      // No typed name in the hashed payload (WR-04); it lives in the mutable meta only.
      attestation: testAttestation(),
    });
    // only {ref, kind} in the chain (D-11)
    expect(Object.keys(ev.actor as object).sort()).toEqual(['kind', 'ref']);

    const link = await db.shareLink.findFirstOrThrow({ where: { cmrId: record.id } });
    expect(link.scope).toBe('VIEW');
    expect(link.token).toBe(record.viewToken);
    expect(link.expiresAt.getTime()).toBeGreaterThan(Date.now() + 300 * 86_400_000);

    const boss = await getBoss();
    const jobs = await boss.findJobs(QUEUES.extract, { key: record.id });
    expect(jobs.length).toBe(1);
    expect(jobs[0]?.data).toEqual({ cmrId: record.id });
  });

  it('verifyChain is valid right after creation', async () => {
    const { record } = await createCmr(input(), { db });
    const verdict = verifyChain(await loadChainInput(record.id, db));
    expect(verdict.valid).toBe(true);
    expect(verdict.entries).toBe(1);
    expect((await verifyRecord(record.id, db)).valid).toBe(true);
  });

  it('20 parallel createCmr calls with the same captureKey create exactly one record', async () => {
    const captureKey = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => createCmr(input({ captureKey }), { db })),
    );
    expect(results).toHaveLength(20);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(results.filter((r) => !r.created)).toHaveLength(19);
    expect(new Set(results.map((r) => r.record.id)).size).toBe(1);
    expect(await db.cmrRecord.count({ where: { captureKey } })).toBe(1);
    const id = results[0]!.record.id;
    expect(await db.auditEvent.count({ where: { cmrId: id } })).toBe(1);
    expect(await db.fileRef.count({ where: { cmrId: id } })).toBe(2);
    expect((await verifyRecord(id, db)).valid).toBe(true);
  });
});

describe('resolveActorRef', () => {
  afterAll(async () => {
    await db.$disconnect();
  });

  it('resolves the system actor to exactly one ActorProfile, sequentially and in parallel', async () => {
    const refs: string[] = [];
    for (let i = 0; i < 3; i++) {
      const a = await db.$transaction((tx) => resolveActorRef(tx, { kind: 'system', label: 'system' }));
      refs.push(a.ref);
    }
    const par = await Promise.all(
      Array.from({ length: 10 }, () =>
        db.$transaction((tx) => resolveActorRef(tx, { kind: 'system', label: 'system' })),
      ),
    );
    refs.push(...par.map((a) => a.ref));
    expect(new Set(refs).size).toBe(1);
    expect(await db.actorProfile.count({ where: { kind: 'system', label: 'system' } })).toBe(1);
  });

  it('handles an office actor with a null deviceId idempotently', async () => {
    const actors = await Promise.all(
      Array.from({ length: 6 }, () =>
        db.$transaction((tx) => resolveActorRef(tx, { kind: 'office_user', label: 'clerk' })),
      ),
    );
    expect(new Set(actors.map((a) => a.ref)).size).toBe(1);
    expect(actors[0]?.kind).toBe('office_user');
    expect(await db.actorProfile.count({ where: { kind: 'office_user', label: 'clerk' } })).toBe(1);
  });

  it('gives two field users with different deviceIds different refs', async () => {
    const a = await db.$transaction((tx) =>
      resolveActorRef(tx, { kind: 'field_user', label: 'Pat', deviceId: 'dev-a' }),
    );
    const b = await db.$transaction((tx) =>
      resolveActorRef(tx, { kind: 'field_user', label: 'Pat', deviceId: 'dev-b' }),
    );
    expect(a.ref).not.toBe(b.ref);
  });
});
