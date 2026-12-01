import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { approveRecord } from '@/lib/cmr/review';
import { createCmr, mutate } from '@/lib/cmr/service';
import { berlinDayStart, loadKpis, type Kpis } from '@/lib/office/kpi';
import { captureInput, TEST_URL } from './helpers';

// FR-O-06 / D-17: KPI numbers come from SQL. A fixed `now` far from every other test's records
// (2031) makes the "today" counts exact; the open-by-flag counts are global, so they are asserted
// as a delta against a baseline taken before the fixtures exist.

process.env.DATABASE_URL = TEST_URL;
const db = createPrismaClient(TEST_URL, 8);
const SYSTEM = { kind: 'system', label: 'system' } as const;
const CLERK = { username: 'kpi_clerk' };

const NOW = new Date('2031-05-15T10:00:00Z'); // Berlin 12:00 CEST, day starts 2031-05-14T22:00Z
const iso = (s: string) => new Date(s);

async function toReview(flags: string[]) {
  const { record } = await createCmr(captureInput(), { db });
  await mutate(
    record.id,
    SYSTEM,
    () => ({ events: [], projection: { reviewStatus: 'NEEDS_REVIEW', flagCodes: flags, pipelineState: 'DONE' } }),
    { db },
  );
  return record.id;
}

async function force(id: string, capturedAt: string, decidedAt?: string) {
  const cap = iso(capturedAt);
  await db.$executeRaw`UPDATE "CmrRecord" SET "capturedAt" = ${cap} WHERE id = ${id}`;
  if (decidedAt) {
    const dec = iso(decidedAt);
    await db.$executeRaw`UPDATE "CmrRecord" SET "decidedAt" = ${dec} WHERE id = ${id}`;
  }
}

async function approved(flags: string[], capturedAt: string, decidedAt: string) {
  const id = await toReview(flags);
  await approveRecord(id, CLERK, undefined, db);
  await force(id, capturedAt, decidedAt);
  return id;
}

let baseline: Kpis;
let after: Kpis;

beforeAll(async () => {
  await getBoss();
  baseline = await loadKpis(db, NOW);

  // Open reviews captured today: a two-flag record, a one-flag record and an unflagged record.
  const a = await toReview(['LOW_CONFIDENCE', 'RESERVATIONS_DELIVERY']);
  const b = await toReview(['LOW_CONFIDENCE']);
  const c = await toReview([]);
  await force(a, '2031-05-15T07:00:00Z');
  await force(b, '2031-05-15T07:05:00Z');
  await force(c, '2031-05-15T07:10:00Z');

  // Approved today: 10 min, 30 min, and one captured just before Berlin midnight (530 min).
  await approved(['LOW_CONFIDENCE'], '2031-05-15T06:00:00Z', '2031-05-15T06:10:00Z');
  const bySystem = await approved([], '2031-05-15T06:00:00Z', '2031-05-15T06:30:00Z');
  // One of today's approvals was made by the automatic rule (SPEC 24.15): only the decider column differs.
  await db.$executeRaw`UPDATE "CmrRecord" SET "decidedBy" = 'system' WHERE id = ${bySystem}`;
  await approved([], '2031-05-14T21:30:00Z', '2031-05-15T06:20:00Z');
  // Approved yesterday: must not count.
  await approved([], '2031-05-14T08:00:00Z', '2031-05-14T08:05:00Z');

  after = await loadKpis(db, NOW);
});

afterAll(async () => {
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

const countOf = (k: Kpis, code: string) => k.openByFlag.find((f) => f.code === code)?.count ?? 0;

describe('loadKpis', () => {
  it('uses the Berlin midnight of the fixed day', () => {
    expect(after.dayStart).toBe(berlinDayStart(NOW).toISOString());
    expect(after.dayStart).toBe('2031-05-14T22:00:00.000Z');
  });

  it('counts records captured since Berlin midnight', () => {
    // 3 open + 2 approved today; the record captured at 21:30Z (23:30 Berlin) is the day before.
    expect(baseline.recordsToday).toBe(0);
    expect(after.recordsToday).toBe(5);
  });

  it('takes the median over records approved today only', () => {
    expect(after.approvedToday).toBe(3);
    expect(after.autoApprovedToday).toBe(1);
    expect(baseline.autoApprovedToday).toBe(0);
    expect(after.medianMinutes).toBe(30);
    expect(baseline.medianMinutes).toBeNull();
  });

  it('counts open reviews once in total and once per flag', () => {
    expect(after.openTotal - baseline.openTotal).toBe(3);
    expect(countOf(after, 'LOW_CONFIDENCE') - countOf(baseline, 'LOW_CONFIDENCE')).toBe(2);
    expect(countOf(after, 'RESERVATIONS_DELIVERY') - countOf(baseline, 'RESERVATIONS_DELIVERY')).toBe(1);
    expect(after.noFlag - baseline.noFlag).toBe(1);
  });

  it('returns plain numbers, never BigInt (T-02-16)', () => {
    for (const f of after.openByFlag) {
      expect(typeof f.count).toBe('number');
      expect(Number.isInteger(f.count)).toBe(true);
    }
    expect(() => JSON.stringify(after)).not.toThrow();
  });

  it('orders flags by count descending, then code', () => {
    const counts = after.openByFlag.map((f) => f.count);
    expect(counts).toEqual([...counts].sort((x, y) => y - x));
  });
});
