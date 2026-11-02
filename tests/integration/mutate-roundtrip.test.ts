import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataHash } from '@/lib/audit/canonical';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { createCmr, mutate } from '@/lib/cmr/service';
import { captureInput, TEST_URL } from './helpers';

process.env.DATABASE_URL = TEST_URL;

const db = createPrismaClient(TEST_URL, 10);
// A second, fresh client: proves verification works from what the database really stored
// (jsonb key order, number formatting, unicode), not from objects held in memory.
const freshDb = createPrismaClient(TEST_URL, 5);
const OFFICE = { kind: 'office_user', label: 'Zoë Łukasiewicz' } as const;

const TRICKY = {
  consignee: { name: 'Müller & Söhne GmbH', city: 'Łódź' },
  weightKg: 12500.5,
  confidence: 0.85,
  tiny: 1e-7,
  big: 12345678901234,
  missing: null,
  matrix: [[1, 2], [3]],
  nested: { z: 1, a: { y: [null, 'ä', 0.1], b: true } },
};

describe('mutate() round-trip through the real database (D-13)', () => {
  beforeAll(async () => {
    await getBoss();
  });

  afterAll(async () => {
    await (await getBoss()).stop({ graceful: false });
    await db.$disconnect();
    await freshDb.$disconnect();
  });

  it('writes a version with the canonical hash and bumps currentVersion', async () => {
    const { record } = await createCmr(captureInput(), { db });
    const res = await mutate(
      record.id,
      OFFICE,
      () => ({
        version: { data: TRICKY, reason: 'extracted' },
        events: [{ type: 'extracted', payload: { model: 'mock' } }],
        projection: { consigneeName: 'Müller & Söhne GmbH', deliveryCity: 'Łódź', reviewStatus: 'NEEDS_REVIEW' },
      }),
      { db },
    );
    expect(res).toMatchObject({ replayed: false, versionNo: 1, headSeq: 2 });

    const v = await db.cmrVersion.findUniqueOrThrow({ where: { cmrId_versionNo: { cmrId: record.id, versionNo: 1 } } });
    expect(v.dataHash).toBe(dataHash(TRICKY));
    expect(v.reason).toBe('extracted');

    const rec = await db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } });
    expect(rec.currentVersion).toBe(1);
    expect(rec.consigneeName).toBe('Müller & Söhne GmbH');
    expect(rec.deliveryCity).toBe('Łódź');
    expect(rec.reviewStatus).toBe('NEEDS_REVIEW');

    const ev = await db.auditEvent.findFirstOrThrow({ where: { cmrId: record.id, seq: 2 } });
    expect(ev.payload).toEqual({ model: 'mock', version: { versionNo: 1, dataHash: dataHash(TRICKY) } });
  });

  it('a chain with unicode, floats, nulls and nested arrays verifies via a fresh client', async () => {
    const { record } = await createCmr(captureInput(), { db });
    await mutate(
      record.id,
      OFFICE,
      () => ({ version: { data: TRICKY, reason: 'extracted' }, events: [{ type: 'extracted', payload: TRICKY }] }),
      { db },
    );
    await mutate(
      record.id,
      OFFICE,
      (ctx) => ({
        version: { data: { ...(ctx.current!.data as object), note: 'Zażółć gęślą jaźń', ratio: 0.1 + 0.2 }, reason: 'office_edit' },
        events: [
          { type: 'office_edit', payload: { changes: [{ path: 'weightKg', from: 12500.5, to: null }] } },
          { type: 'flag_added', payload: { code: 'UNICODE', arr: [[1, 2], [3], []] } },
        ],
      }),
      { db },
    );

    const verdict = await verifyRecord(record.id, freshDb);
    expect(verdict).toMatchObject({ valid: true, versionsValid: true, filesValid: true, entries: 4 });
    expect(verdict.problems).toEqual([]);
  });

  it('a no-op plan (null) writes nothing', async () => {
    const { record } = await createCmr(captureInput(), { db });
    const res = await mutate(record.id, OFFICE, () => null, { db });
    expect(res).toMatchObject({ replayed: false, noop: true, headSeq: 1 });
    expect(await db.auditEvent.count({ where: { cmrId: record.id } })).toBe(1);
  });

  it('clears nullable JSON columns with null', async () => {
    const { record } = await createCmr(captureInput(), { db });
    await mutate(
      record.id,
      OFFICE,
      () => ({ events: [{ type: 'extracted', payload: {} }], projection: { extraction: { a: 1 }, flags: [{ code: 'X' }] } }),
      { db },
    );
    await mutate(
      record.id,
      OFFICE,
      () => ({ events: [{ type: 'office_edit', payload: {} }], projection: { extraction: null, flags: null } }),
      { db },
    );
    const rec = await db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } });
    expect(rec.extraction).toBeNull();
    expect(rec.flags).toEqual([]);
  });
});
