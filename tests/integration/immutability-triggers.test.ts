import 'dotenv/config';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// FR-T-05 / T-01-05: history tables reject UPDATE, DELETE and TRUNCATE at the database level.
const url = process.env.TEST_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_test';

describe('immutability triggers (FR-T-05)', () => {
  const client = new pg.Client({ connectionString: url });

  const CMR_ID = 'cmr_trigger_test';
  const BLOB_ID = 'blob_trigger_test';

  beforeAll(async () => {
    await client.connect();
    await client.query(
      `INSERT INTO "CmrRecord" (id, "publicId", "statusToken", origin, stage, "reviewStatus", "capturedAt", "updatedAt")
       VALUES ($1, 'CMR-TEST-0001', 'status_token_trigger_test', 'PAPER', 'CAPTURED', 'PROCESSING', now(), now())`,
      [CMR_ID],
    );
  });

  afterAll(async () => {
    await client.end();
  });

  // Each entry inserts one minimal row and names the UPDATE that must be rejected.
  const tables = [
    {
      table: 'AuditEvent',
      insert: `INSERT INTO "AuditEvent" (id, "cmrId", seq, type, actor, payload, at, "prevHash", hash, canonical)
               VALUES ('audit_t1', '${CMR_ID}', 1, 'received', '{"ref":"a","kind":"system"}', '{}', now(), 'GENESIS', 'h1', '{}')`,
      update: `UPDATE "AuditEvent" SET type = 'tampered' WHERE id = 'audit_t1'`,
      del: `DELETE FROM "AuditEvent" WHERE id = 'audit_t1'`,
    },
    {
      table: 'CmrVersion',
      insert: `INSERT INTO "CmrVersion" (id, "cmrId", "versionNo", data, canonical, "dataHash", reason, "actorRef", "actorKind", at)
               VALUES ('ver_t1', '${CMR_ID}', 1, '{}', '{}', 'h', 'extracted', 'a', 'system', now())`,
      update: `UPDATE "CmrVersion" SET reason = 'tampered' WHERE id = 'ver_t1'`,
      del: `DELETE FROM "CmrVersion" WHERE id = 'ver_t1'`,
    },
    {
      table: 'Blob',
      insert: `INSERT INTO "Blob" (id, data) VALUES ('${BLOB_ID}', '\\x00ff'::bytea)`,
      update: `UPDATE "Blob" SET data = '\\x0000'::bytea WHERE id = '${BLOB_ID}'`,
      del: `DELETE FROM "Blob" WHERE id = '${BLOB_ID}'`,
    },
    {
      table: 'FileRef',
      insert: `INSERT INTO "FileRef" (id, "cmrId", kind, page, mime, sha256, "blobId", bytes)
               VALUES ('file_t1', '${CMR_ID}', 'ORIGINAL_PAGE', 1, 'image/jpeg', 'abc', '${BLOB_ID}', 2)`,
      update: `UPDATE "FileRef" SET mime = 'text/plain' WHERE id = 'file_t1'`,
      del: `DELETE FROM "FileRef" WHERE id = 'file_t1'`,
    },
  ];

  it('inserts still work on every protected table', async () => {
    // Blob must exist before FileRef, so insert in the declared order (Blob precedes FileRef).
    for (const t of tables) {
      const res = await client.query(t.insert);
      expect(res.rowCount, t.table).toBe(1);
    }
  });

  for (const t of tables) {
    it(`${t.table}: UPDATE is rejected`, async () => {
      await expect(client.query(t.update)).rejects.toThrow(/immutable table/);
    });
    it(`${t.table}: DELETE is rejected`, async () => {
      await expect(client.query(t.del)).rejects.toThrow(/immutable table/);
    });
    it(`${t.table}: TRUNCATE is rejected`, async () => {
      await expect(client.query(`TRUNCATE TABLE "${t.table}" CASCADE`)).rejects.toThrow(
        /immutable table/,
      );
    });
  }

  it('rows are unchanged after the rejected statements', async () => {
    const res = await client.query(`SELECT reason FROM "CmrVersion" WHERE id = 'ver_t1'`);
    expect(res.rows[0].reason).toBe('extracted');
  });
});
