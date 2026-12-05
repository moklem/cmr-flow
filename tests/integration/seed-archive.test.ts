import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { createPrismaClient } from '@/lib/db';
import { archiveCaptureKey, seedArchiveRecords } from '@/lib/demo/seed-archive';
import { parseInboxFilters, queryInbox } from '@/lib/office/inbox-query';
import { runSeed } from '@/prisma/seed';
import { ARCHIVE_ENTRIES } from '@/prisma/seed-data/archive-records';
import { TEST_URL } from './helpers';

// Pitch archive (SPEC 24.17): sixteen decided records through the real kernel, backdated by the seed
// clock, with valid hash chains and findable by the inbox search.

process.env.DATABASE_URL = TEST_URL;
const db = createPrismaClient(TEST_URL, 4);
const NOW = new Date();
const keys = ARCHIVE_ENTRIES.map(archiveCaptureKey);

beforeAll(async () => {
  const seed = await runSeed(db, { BACKOFFICE_USERS: '', SEED_API_KEY: '' });
  const out = await seedArchiveRecords({ captureLinkToken: seed.captureLink.token, clerk: 'clerk_archive', now: NOW, db });
  expect(out.missing).toEqual([]);
  expect(out.seeded).toHaveLength(16);
}, 120_000);

afterAll(async () => {
  await db.$disconnect();
});

const load = () =>
  db.cmrRecord.findMany({
    where: { captureKey: { in: keys } },
    select: { id: true, orderRef: true, reviewStatus: true, decidedBy: true, flagCodes: true, createdAt: true, capturedAt: true },
  });

describe('seedArchiveRecords', () => {
  it('builds the planned mix of decisions', async () => {
    const rows = await load();
    expect(rows).toHaveLength(16);
    const by = (s: string, d: string | null) => rows.filter((r) => r.reviewStatus === s && r.decidedBy === d).length;
    expect(by('APPROVED', 'system')).toBe(9);
    expect(by('APPROVED', 'office')).toBe(3);
    expect(by('REJECTED', 'office')).toBe(1);
    expect(by('NEEDS_REVIEW', null)).toBe(3);
    const flagsOf = (n: string) => rows.find((r) => r.orderRef?.endsWith(n))!.flagCodes;
    expect(flagsOf('211')).toContain('RESERVATIONS_DELIVERY');
    expect(flagsOf('214')).toContain('POD_INCOMPLETE');
    expect(flagsOf('215')).toContain('DATA_MISMATCH');
  });

  it('dates records and events by the invented history, and every chain verifies', async () => {
    const rows = await load();
    for (const r of rows) {
      expect(r.createdAt.getTime()).toBe(r.capturedAt.getTime());
      expect(r.capturedAt.getTime()).toBeLessThan(NOW.getTime());
      const verdict = await verifyRecord(r.id, db);
      expect(verdict.valid).toBe(true);
    }
    const edited = rows.find((r) => r.orderRef?.endsWith('208'))!;
    const events = await db.auditEvent.findMany({ where: { cmrId: edited.id }, orderBy: { seq: 'asc' } });
    expect(events.map((e) => e.type)).toEqual(['captured', 'extracted', 'matched', 'office_edit', 'approved']);
    expect(new Date(events[0]!.at).getTime()).toBe(edited.capturedAt.getTime());
    expect(new Date(events.at(-1)!.at).getTime()).toBeGreaterThan(edited.capturedAt.getTime() + 3_600_000);
  });

  it('is idempotent: a second run keeps the existing records', async () => {
    const link = await db.captureLink.findFirstOrThrow({ where: { label: 'Demo dock' } });
    const out = await seedArchiveRecords({ captureLinkToken: link.token, clerk: 'clerk_archive', now: NOW, db });
    expect(out.seeded).toHaveLength(16);
    expect(await db.cmrRecord.count({ where: { captureKey: { in: keys } } })).toBe(16);
  });

  it('the inbox search finds archive records by city and consignee', async () => {
    const city = await queryInbox(parseInboxFilters({ status: 'ALL', q: 'wrocław' }), db);
    expect(city.rows.map((r) => r.orderRef)).toContain('DSV-RD-2026-100203');
    const consignee = await queryInbox(parseInboxFilters({ status: 'ALL', q: 'csepel' }), db);
    expect(consignee.rows.map((r) => r.orderRef)).toContain('DSV-RD-2026-100209');
  });
});
