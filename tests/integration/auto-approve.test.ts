import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { editFields, linkOrder } from '@/lib/cmr/office-edit';
import { approveRecord } from '@/lib/cmr/review';
import { createCmr } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import { MockExtractionClient } from '@/lib/extraction/mock';
import { runExtraction } from '@/lib/extraction/pipeline';
import { getBoss } from '@/lib/jobs/boss';
import { seedOrders } from '@/prisma/seed-data/orders';
import { captureInput, page, testAttestation, TEST_URL } from './helpers';

// SPEC 24.15: automatic approval by the system at match confidence >= 0.80, through the real
// pipeline (mock extraction), the decision step and the mutation kernel. Default threshold.

process.env.DATABASE_URL = TEST_URL;
process.env.MOCK_LATENCY_MS = '0';
process.env.EXTRACTION_MODE = 'mock';
process.env.CONFIRM_THRESHOLD = '0.85';
delete process.env.AUTO_APPROVE_MIN_MATCH;

const db = createPrismaClient(TEST_URL, 10);
const client = new MockExtractionClient();
const clerk = { username: 'autoclerk' };
let sub: { id: string };

const load = (id: string) => db.cmrRecord.findUniqueOrThrow({ where: { id } });
const eventsOf = (id: string) => db.auditEvent.findMany({ where: { cmrId: id }, orderBy: { seq: 'asc' } });
const hooksOf = (id: string, event: string) => db.webhookDelivery.findMany({ where: { cmrId: id, event } });

async function run(scenario: string, seed: number, clearEarlier = true) {
  // Earlier records of the shared database must not count as duplicates of this one.
  if (clearEarlier) await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "reviewStatus" = 'REJECTED'`);
  const { record } = await createCmr(
    captureInput({ pages: [page(seed)], meta: { qualityOverrides: [], attestation: testAttestation(), mockScenario: scenario } }),
    { db },
  );
  expect((await runExtraction(record.id, { client })).outcome).toBe('done');
  return { ...record, row: await load(record.id) };
}

beforeAll(async () => {
  await getBoss();
  for (const { dsvOrderId, ...rest } of seedOrders(new Date())) {
    await db.order.upsert({ where: { dsvOrderId }, create: { dsvOrderId, ...rest }, update: rest });
  }
  sub = await db.webhookSubscription.create({
    data: {
      url: 'https://hooks.example.test/auto',
      events: ['cmr.approved', 'cmr.needs_review'],
      secret: 'test-secret-1234567890',
    },
    select: { id: true },
  });
});

afterAll(async () => {
  await db.webhookSubscription.update({ where: { id: sub.id }, data: { active: false } });
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('automatic approval through the pipeline', () => {
  it('a clean POD that matches its order exactly is approved by the system, in one transaction', async () => {
    const r = await run('pod-clean-100002', 301);
    const row = r.row;
    expect(row).toMatchObject({ reviewStatus: 'APPROVED', decidedBy: 'system', matchStatus: 'MATCHED', matchScore: 1 });
    expect(row.decidedAt).not.toBeNull();
    expect(row.flagCodes).toEqual([]);

    const evs = await eventsOf(r.id);
    expect(evs.map((e) => e.type)).toEqual(['captured', 'extracted', 'matched', 'approved']);
    const approved = evs.filter((e) => e.type === 'approved');
    expect(approved).toHaveLength(1);
    expect(approved[0]!.actor).toMatchObject({ kind: 'system' });
    expect(approved[0]!.payload).toMatchObject({ by: 'system', rule: 'match_confidence', matchScore: 1, threshold: 0.8 });

    // cmr.approved is in the outbox; cmr.needs_review is not (the record never waited for a clerk)
    const hooks = await hooksOf(r.id, 'cmr.approved');
    expect(hooks).toHaveLength(1);
    expect(hooks[0]!.payload).toMatchObject({
      cmrId: r.id,
      reviewStatus: 'APPROVED',
      decidedBy: 'system',
      dsvOrderId: 'DSV-RD-2026-100002',
      podStatus: 'APPROVED',
    });
    expect(await hooksOf(r.id, 'cmr.needs_review')).toHaveLength(0);

    // podStatus is derived in the same transaction
    const order = await db.order.findUniqueOrThrow({ where: { dsvOrderId: 'DSV-RD-2026-100002' } });
    expect(order.podStatus).toBe('APPROVED');
    expect((await verifyRecord(r.id, db)).valid).toBe(true);
  });

  it('a second upload of the same document is a suspected duplicate and goes to a clerk', async () => {
    const second = await run('pod-clean-100002', 302, false);
    expect(second.row.flagCodes).toContain('DUPLICATE_SUSPECTED');
    expect(second.row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(second.row.decidedBy).toBeNull();
    expect(await hooksOf(second.id, 'cmr.approved')).toHaveLength(0);
    expect(await hooksOf(second.id, 'cmr.needs_review')).toHaveLength(1);
  });

  it('a match below the threshold (a suggestion, 0.5 to 0.8) stays in NEEDS_REVIEW', async () => {
    const r = await run('pod-noref-suggested', 303);
    expect(r.row.matchStatus).toBe('SUGGESTED');
    expect(r.row.matchScore!).toBeLessThan(0.8);
    expect(r.row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(r.row.decidedBy).toBeNull();
    expect((await eventsOf(r.id)).some((e) => e.type === 'approved')).toBe(false);
    expect(await hooksOf(r.id, 'cmr.needs_review')).toHaveLength(1);
  });

  it('no order match at all stays in NEEDS_REVIEW', async () => {
    const r = await run('pod-noref-unmatched', 304);
    expect(r.row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(r.row.flagCodes).toContain('ORDER_UNMATCHED');
  });

  it('hard stops hold even with an exact order reference: DATA_MISMATCH and reservations at delivery', async () => {
    const r = await run('pod-reservations-100008', 305);
    expect(r.row.matchStatus).toBe('MATCHED');
    expect(r.row.flagCodes).toEqual(expect.arrayContaining(['DATA_MISMATCH', 'RESERVATIONS_DELIVERY']));
    expect(r.row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(await hooksOf(r.id, 'cmr.approved')).toHaveLength(0);
  });

  it('a POD without a receiver signature (POD_INCOMPLETE) stays in NEEDS_REVIEW', async () => {
    const r = await run('pod-unsigned-100004', 306);
    expect(r.row.flagCodes).toContain('POD_INCOMPLETE');
    expect(r.row.reviewStatus).toBe('NEEDS_REVIEW');
  });

  it('not a CMR (NOT_A_CMR) stays in NEEDS_REVIEW', async () => {
    const r = await run('not-a-cmr', 307);
    expect(r.row.flagCodes).toContain('NOT_A_CMR');
    expect(r.row.reviewStatus).toBe('NEEDS_REVIEW');
  });

  it('a failed extraction (EXTRACTION_FAILED) stays in NEEDS_REVIEW', async () => {
    const { record } = await createCmr(captureInput({ pages: [page(308)] }), { db });
    const { failExtraction } = await import('@/lib/extraction/pipeline');
    await failExtraction(record.id, 'test');
    const row = await load(record.id);
    expect(row.flagCodes).toEqual(['EXTRACTION_FAILED']);
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
  });
});

describe('an automatic approval is reopened by later changes (SPEC 24.9)', () => {
  it('an office edit of a value reopens it: reopened event, cmr.needs_review, a clerk approves again', async () => {
    const r = await run('pod-clean-100002', 311);
    expect(r.row).toMatchObject({ reviewStatus: 'APPROVED', decidedBy: 'system' });

    const res = await editFields(r.id, clerk, [{ path: 'goods.packagesTotal', value: 15 }], db);
    expect(res.changed).toBe(true);
    const row = await load(r.id);
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(row.decidedBy).toBeNull();
    expect(row.decidedAt).toBeNull();

    const evs = await eventsOf(r.id);
    const reopened = evs.filter((e) => e.type === 'reopened');
    expect(reopened).toHaveLength(1);
    expect(reopened[0]!.payload).toMatchObject({ previousDecision: 'APPROVED', previousDecidedBy: 'system' });
    expect((reopened[0]!.payload as { reasons: string[] }).reasons).toContain('data_changed');
    // an office edit never approves again, not even if the match is still perfect
    expect(evs.filter((e) => e.type === 'approved')).toHaveLength(1);
    expect(await hooksOf(r.id, 'cmr.needs_review')).toHaveLength(1);
    expect(await hooksOf(r.id, 'cmr.approved')).toHaveLength(1);

    const again = await approveRecord(r.id, clerk, undefined, db);
    // flags from the edit (DATA_MISMATCH is only a warning for a clerk) must not block the clerk
    expect(again).toMatchObject({ reviewStatus: 'APPROVED', decidedBy: 'office', changed: true });
    expect(await hooksOf(r.id, 'cmr.approved')).toHaveLength(2);
    expect((await verifyRecord(r.id, db)).valid).toBe(true);
  });

  it('a changed order link reopens it', async () => {
    const r = await run('pod-clean-100002', 312);
    expect(r.row).toMatchObject({ reviewStatus: 'APPROVED', decidedBy: 'system' });
    const other = await db.order.findUniqueOrThrow({ where: { dsvOrderId: 'DSV-RD-2026-100003' } });
    await linkOrder(r.id, clerk, other.id, db);
    const row = await load(r.id);
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
    const reopened = (await eventsOf(r.id)).filter((e) => e.type === 'reopened');
    expect(reopened).toHaveLength(1);
    expect((reopened[0]!.payload as { reasons: string[] }).reasons).toContain('order_changed');
  });
});
