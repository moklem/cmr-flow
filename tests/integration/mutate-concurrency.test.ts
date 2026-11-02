import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { createCmr, mutate } from '@/lib/cmr/service';
import { captureInput, TEST_URL } from './helpers';

process.env.DATABASE_URL = TEST_URL;

// Pool larger than the fan-out (RESEARCH Pitfall 5): otherwise transactions would queue in the
// pool and the test could pass for the wrong reason.
const db = createPrismaClient(TEST_URL, 30);
const OFFICE = { kind: 'office_user', label: 'clerk-1' } as const;

describe('mutate() under concurrency (FR-T-02, T-01-17)', () => {
  beforeAll(async () => {
    await getBoss();
  });

  afterAll(async () => {
    await (await getBoss()).stop({ graceful: false });
    await db.$disconnect();
  });

  it('20 parallel mutations on one record produce seq 1..21 and a valid chain', async () => {
    const { record } = await createCmr(captureInput(), { db });

    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        mutate(record.id, OFFICE, () => ({ events: [{ type: 'office_edit', payload: { n: i } }] }), { db }),
      ),
    );
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(0);

    const events = await db.auditEvent.findMany({ where: { cmrId: record.id }, orderBy: { seq: 'asc' } });
    expect(events.map((e) => e.seq)).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
    // every event links to its predecessor
    for (let i = 1; i < events.length; i++) expect(events[i]!.prevHash).toBe(events[i - 1]!.hash);
    // each of the 20 payloads is present exactly once
    const ns = events.slice(1).map((e) => (e.payload as { n: number }).n);
    expect([...ns].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i));

    const rec = await db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } });
    expect(rec.headSeq).toBe(21);
    expect(rec.headHash).toBe(events[20]!.hash);

    const verdict = await verifyRecord(record.id, db);
    expect(verdict).toMatchObject({ valid: true, versionsValid: true, filesValid: true, entries: 21 });
  });

  it('20 parallel version-writing mutations number versions 1..20 without gaps', async () => {
    const { record } = await createCmr(captureInput(), { db });

    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        mutate(
          record.id,
          OFFICE,
          (ctx) => ({
            version: { data: { fields: { n: i }, base: ctx.current?.versionNo ?? 0 }, reason: 'office_edit' },
            events: [{ type: 'office_edit', payload: { n: i } }],
          }),
          { db },
        ),
      ),
    );
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(0);

    const versions = await db.cmrVersion.findMany({ where: { cmrId: record.id }, orderBy: { versionNo: 'asc' } });
    expect(versions.map((v) => v.versionNo)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    const rec = await db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } });
    expect(rec.currentVersion).toBe(20);
    // the lock makes each mutation see the previous one: base is 0..19, each exactly once
    const bases = versions.map((v) => (v.data as { base: number }).base).sort((a, b) => a - b);
    expect(bases).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect((await verifyRecord(record.id, db)).valid).toBe(true);
  });

  it('throws NOT_FOUND for an unknown record', async () => {
    await expect(
      mutate('does-not-exist', OFFICE, () => ({ events: [{ type: 'office_edit', payload: {} }] }), { db }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
