import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalJson, dataHash, sha256Hex } from '@/lib/audit/canonical';
import { SYSTEM_ACTOR, resolveActorRef } from '@/lib/cmr/actors';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { editFields } from '@/lib/cmr/office-edit';
import { approveRecord } from '@/lib/cmr/review';
import { appendEventsTx, createCmr } from '@/lib/cmr/service';
import { newPublicId, newToken } from '@/lib/cmr/ids';
import { createPrismaClient } from '@/lib/db';
import { MockExtractionClient } from '@/lib/extraction/mock';
import { runExtraction } from '@/lib/extraction/pipeline';
import { getBoss } from '@/lib/jobs/boss';
import { storage } from '@/lib/storage';
import { seedOrders } from '@/prisma/seed-data/orders';
import { clientConfig } from '../../scripts/tamper-demo';
import { captureInput, page, testAttestation, TEST_URL } from './helpers';

process.env.DATABASE_URL = TEST_URL;
process.env.MOCK_LATENCY_MS = '0';
process.env.EXTRACTION_MODE = 'mock';
process.env.CONFIRM_THRESHOLD = '0.85';
// These tests exercise the clerk flow: automatic approval is switched off here (SPEC 24.15 is in auto-approve.test.ts).
process.env.AUTO_APPROVE_MIN_MATCH = '2';

/**
 * CR-01: the verifier must tie events, versions and files to the record head and to each other.
 * The tampering below uses the same technique as scripts/tamper-demo.ts: the immutability
 * triggers of one table are switched off inside a transaction and always switched back on.
 */
const db = createPrismaClient(TEST_URL, 10);
const extractionClient = new MockExtractionClient();
const clerk = { username: `anchorclerk_${randomBytes(3).toString('hex')}` };
let pgClient: pg.Client;
let seedCounter = 300;

async function tamperSql(table: string, sql: string, params: unknown[]): Promise<number> {
  let rows = 0;
  try {
    await pgClient.query('BEGIN');
    await pgClient.query(`ALTER TABLE "${table}" DISABLE TRIGGER USER`);
    rows = (await pgClient.query(sql, params)).rowCount ?? 0;
    await pgClient.query('COMMIT');
  } catch (err) {
    await pgClient.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await pgClient.query(`ALTER TABLE "${table}" ENABLE TRIGGER USER`);
  }
  expect(rows).toBeGreaterThan(0);
  return rows;
}

/** A record through capture and mock extraction: events captured..., versions 1. */
async function extracted(pageCount = 1) {
  // Earlier records of other suites share the seed orders: keep them from looking like duplicates.
  await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "reviewStatus" = 'REJECTED'`);
  const pages = Array.from({ length: pageCount }, (_, i) => page(seedCounter++ + i * 1000));
  const { record } = await createCmr(
    captureInput({
      pages,
      meta: { qualityOverrides: [], attestation: testAttestation(), mockScenario: 'pod-reservations-100008' },
    }),
    { db },
  );
  expect((await runExtraction(record.id, { client: extractionClient })).outcome).toBe('done');
  return record;
}

const verdictOf = (id: string) => verifyRecord(id, db);

beforeAll(async () => {
  await getBoss();
  for (const { dsvOrderId, ...rest } of seedOrders(new Date())) {
    await db.order.upsert({ where: { dsvOrderId }, create: { dsvOrderId, ...rest }, update: rest });
  }
  pgClient = new pg.Client(clientConfig(TEST_URL));
  await pgClient.connect();
});

afterAll(async () => {
  await pgClient.end();
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('legitimate records still verify (CR-01 must not create false negatives)', () => {
  it('a freshly captured record (no versions yet)', async () => {
    const { record } = await createCmr(captureInput({ pages: [page(seedCounter++), page(seedCounter++)] }), { db });
    const v = await verdictOf(record.id);
    expect(v).toMatchObject({ valid: true, headValid: true, anchorsValid: true, failures: [], entries: 1 });
  });

  it('an extracted record', async () => {
    const rec = await extracted(2);
    const v = await verdictOf(rec.id);
    expect(v.valid).toBe(true);
    expect(v.entries).toBeGreaterThan(1);
    expect((await db.cmrVersion.count({ where: { cmrId: rec.id } })) >= 1).toBe(true);
  });

  it('after an office edit', async () => {
    const rec = await extracted();
    await editFields(rec.id, clerk, [{ path: 'consignee.name', value: 'Anchor Edit Test GmbH' }], db);
    expect((await db.cmrVersion.count({ where: { cmrId: rec.id } })) >= 2).toBe(true);
    expect((await verdictOf(rec.id)).valid).toBe(true);
  });

  it('after approval', async () => {
    const rec = await extracted();
    await approveRecord(rec.id, clerk, undefined, db);
    expect((await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } })).reviewStatus).toBe('APPROVED');
    const v = await verdictOf(rec.id);
    expect(v).toMatchObject({ valid: true, failures: [] });
  });

  it('a legacy-shaped record: captured event without a pages list, an unlisted file, no versions', async () => {
    const rec = await db.cmrRecord.create({
      data: {
        publicId: newPublicId(),
        statusToken: newToken(),
        origin: 'PAPER',
        stage: 'CAPTURED',
        reviewStatus: 'NEEDS_REVIEW',
        capturedAt: new Date(),
      },
      select: { id: true, headSeq: true, headHash: true },
    });
    await db.$transaction(async (tx) => {
      const actor = await resolveActorRef(tx, SYSTEM_ACTOR);
      const bytes = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
      const { blobId } = await storage.put(tx, bytes);
      await tx.fileRef.create({
        data: { cmrId: rec.id, kind: 'ORIGINAL_PAGE', page: 1, mime: 'image/jpeg', sha256: sha256Hex(bytes), blobId, bytes: bytes.length },
      });
      await appendEventsTx(tx, rec, actor, [{ type: 'captured', payload: { note: 'older shape, no pages list' } }]);
    });
    const v = await verdictOf(rec.id);
    expect(v).toMatchObject({ valid: true, failures: [], entries: 1 });
  });
});

describe('tampering with the database is detected (CR-01)', () => {
  it('deleting the last event: the chain prefix is intact but the head no longer matches', async () => {
    const rec = await extracted();
    const before = await verdictOf(rec.id);
    expect(before.valid).toBe(true);
    await tamperSql(
      'AuditEvent',
      `DELETE FROM "AuditEvent" WHERE "cmrId" = $1 AND seq = (SELECT max(seq) FROM "AuditEvent" WHERE "cmrId" = $1)`,
      [rec.id],
    );
    const after = await verdictOf(rec.id);
    expect(after.valid).toBe(false);
    expect(after.headValid).toBe(false);
    expect(after.brokenAtSeq).toBeNull();
    expect(after.entries).toBe(before.entries - 1);
    expect(after.failures).toContain('head');
  });

  it('deleting all events', async () => {
    const rec = await extracted();
    await tamperSql('AuditEvent', `DELETE FROM "AuditEvent" WHERE "cmrId" = $1`, [rec.id]);
    const after = await verdictOf(rec.id);
    expect(after.valid).toBe(false);
    expect(after.entries).toBe(0);
    expect(after.headHash).toBeNull();
    expect(after.failures).toContain('head');
  });

  it('altering a version dataHash', async () => {
    const rec = await extracted();
    await tamperSql('CmrVersion', `UPDATE "CmrVersion" SET "dataHash" = $2 WHERE "cmrId" = $1 AND "versionNo" = 1`, [
      rec.id,
      'c'.repeat(64),
    ]);
    const after = await verdictOf(rec.id);
    expect(after.valid).toBe(false);
    expect(after.versionsValid).toBe(false);
    expect(after.failures).toContain('versions');
  });

  it('rewriting a version (data, canonical and dataHash together) is caught by the event fingerprint', async () => {
    const rec = await extracted();
    const forged = { forged: true };
    await tamperSql(
      'CmrVersion',
      `UPDATE "CmrVersion" SET data = $2::jsonb, canonical = $3, "dataHash" = $4 WHERE "cmrId" = $1 AND "versionNo" = 1`,
      [rec.id, JSON.stringify(forged), canonicalJson(forged), dataHash(forged)],
    );
    const after = await verdictOf(rec.id);
    expect(after.valid).toBe(false);
    expect(after.failures).toEqual(['versionAnchors']);
  });

  it('deleting a version row', async () => {
    const rec = await extracted();
    await editFields(rec.id, clerk, [{ path: 'consignee.name', value: 'Anchor Delete Test GmbH' }], db);
    expect((await verdictOf(rec.id)).valid).toBe(true);
    await tamperSql('CmrVersion', `DELETE FROM "CmrVersion" WHERE "cmrId" = $1 AND "versionNo" = 2`, [rec.id]);
    const after = await verdictOf(rec.id);
    expect(after.valid).toBe(false);
    expect(after.failures).toContain('versionAnchors');
  });

  it('altering a file sha256', async () => {
    const rec = await extracted();
    await tamperSql('FileRef', `UPDATE "FileRef" SET sha256 = $2 WHERE "cmrId" = $1`, [rec.id, 'd'.repeat(64)]);
    const after = await verdictOf(rec.id);
    expect(after.valid).toBe(false);
    expect(after.filesValid).toBe(false);
    expect(after.failures).toEqual(expect.arrayContaining(['files', 'fileAnchors']));
  });

  it('replacing the blob bytes and the FileRef sha256 together is caught by the captured event', async () => {
    const rec = await extracted();
    const forged = Buffer.from([0xff, 0xd8, 0xff, 9, 9, 9, 9]);
    const file = await db.fileRef.findFirstOrThrow({ where: { cmrId: rec.id }, select: { blobId: true } });
    await tamperSql('Blob', `UPDATE "Blob" SET data = $2 WHERE id = $1`, [file.blobId, forged]);
    await tamperSql('FileRef', `UPDATE "FileRef" SET sha256 = $2 WHERE "cmrId" = $1`, [rec.id, sha256Hex(forged)]);
    const after = await verdictOf(rec.id);
    expect(after.valid).toBe(false);
    expect(after.failures).toEqual(['fileAnchors']);
  });

  it('deleting a FileRef row', async () => {
    const rec = await extracted(2);
    expect((await verdictOf(rec.id)).valid).toBe(true);
    await tamperSql('FileRef', `DELETE FROM "FileRef" WHERE "cmrId" = $1 AND page = 2`, [rec.id]);
    const after = await verdictOf(rec.id);
    expect(after.valid).toBe(false);
    expect(after.failures).toEqual(['fileAnchors']);
  });

  it('the triggers are enabled again after each tamper (a plain DELETE is rejected)', async () => {
    const rec = await extracted();
    await expect(pgClient.query(`DELETE FROM "CmrVersion" WHERE "cmrId" = $1`, [rec.id])).rejects.toThrow(
      /immutable table/,
    );
  });
});
