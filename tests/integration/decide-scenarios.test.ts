import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { decideInTx } from '@/lib/cmr/decide';
import { listLeaves } from '@/lib/cmr/fields';
import { approveRecord, rejectRecord } from '@/lib/cmr/review';
import { cmrFieldsSchema } from '@/lib/cmr/schema';
import { createCmr, mutate } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import { MockExtractionClient } from '@/lib/extraction/mock';
import { runExtraction } from '@/lib/extraction/pipeline';
import { getBoss } from '@/lib/jobs/boss';
import { seedOrders } from '@/prisma/seed-data/orders';
import { captureInput, page, testAttestation, TEST_URL } from './helpers';

// The pipeline, the kernel and the decision step use the lazy singletons, which read env.
process.env.DATABASE_URL = TEST_URL;
process.env.MOCK_LATENCY_MS = '0';
process.env.EXTRACTION_MODE = 'mock';
process.env.CONFIRM_THRESHOLD = '0.85';
const db = createPrismaClient(TEST_URL, 10);
const client = new MockExtractionClient();

type Row = Awaited<ReturnType<typeof load>>;

async function load(id: string) {
  return db.cmrRecord.findUniqueOrThrow({ where: { id } });
}

/** Upload through createCmr with a mock scenario and run the extraction. Distinct page bytes per seed. */
async function run(scenario: string, seed: number, pages = [page(seed)]) {
  const { record } = await createCmr(
    captureInput({ pages, meta: { qualityOverrides: [], attestation: testAttestation(), mockScenario: scenario } }),
    { db },
  );
  const out = await runExtraction(record.id, { client });
  expect(out.outcome).toBe('done');
  return { ...record, row: await load(record.id) };
}

const eventsOf = (cmrId: string) => db.auditEvent.findMany({ where: { cmrId }, orderBy: { seq: 'asc' } });
const deliveriesOf = (cmrId: string, event: string) => db.webhookDelivery.findMany({ where: { cmrId, event } });
const flagCodes = (row: Row) => [...row.flagCodes].sort();

async function expectValidChain(id: string) {
  expect((await verifyRecord(id, db)).valid).toBe(true);
}

let sub: { id: string };

beforeAll(async () => {
  await getBoss();
  // Only the orders: seeding users or the capture link would disturb seed.test.ts, which counts them.
  for (const { dsvOrderId, ...rest } of seedOrders(new Date())) {
    await db.order.upsert({ where: { dsvOrderId }, create: { dsvOrderId, ...rest }, update: rest });
  }
  // Other test files leave records behind in this shared database, with the same orders and
  // moments. Mark them REJECTED (CmrRecord is a plain mutable projection) so they cannot be
  // taken for earlier duplicates of the scenarios below.
  await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "reviewStatus" = 'REJECTED'`);
  sub = await db.webhookSubscription.create({
    data: { url: 'https://hooks.example.test/cmr', events: ['cmr.approved', 'cmr.needs_review'], secret: 'test-secret-1234567890' },
    select: { id: true },
  });
});

afterAll(async () => {
  await db.webhookSubscription.update({ where: { id: sub.id }, data: { active: false } });
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('D-17 scenarios through the real pipeline (mock extraction)', () => {
  let clean: Awaited<ReturnType<typeof run>>;

  it('pod-clean-100002 -> NEEDS_REVIEW (never auto-approved), MATCHED by exact ref, one cmr.needs_review row', async () => {
    clean = await run('pod-clean-100002', 101);
    const row = clean.row;
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(row.decidedBy).toBeNull();
    expect(row.decidedAt).toBeNull();
    expect(row.matchStatus).toBe('MATCHED');
    expect(row.matchScore).toBe(1);
    expect(row.flagCodes).toEqual([]);
    const order = await db.order.findUniqueOrThrow({ where: { dsvOrderId: 'DSV-RD-2026-100002' } });
    expect(row.orderId).toBe(order.id);
    expect(row.orderRef).toBe('DSV-RD-2026-100002');

    const evs = await eventsOf(clean.id);
    expect(evs.map((e) => e.type)).toEqual(['captured', 'extracted', 'matched']);
    expect(evs.map((e) => e.type)).not.toContain('approved');

    const hooks = await deliveriesOf(clean.id, 'cmr.needs_review');
    expect(hooks).toHaveLength(1);
    expect(hooks[0]!.payload).toMatchObject({ cmrId: clean.id, publicId: clean.publicId, reviewStatus: 'NEEDS_REVIEW', orderId: order.id });
    expect(await deliveriesOf(clean.id, 'cmr.approved')).toHaveLength(0);
    await expectValidChain(clean.id);
  });

  it('a second pod-clean-100002 upload -> DUPLICATE_SUSPECTED and NEEDS_REVIEW; the first stays in review', async () => {
    const second = await run('pod-clean-100002', 102);
    expect(second.row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(second.row.flagCodes).toContain('DUPLICATE_SUSPECTED');
    const flag = (second.row.flags as { code: string; params?: { publicId?: string } }[]).find((f) => f.code === 'DUPLICATE_SUSPECTED');
    expect(flag?.params?.publicId).toBe(clean.publicId);
    expect((await load(clean.id)).reviewStatus).toBe('NEEDS_REVIEW');
    expect(await deliveriesOf(second.id, 'cmr.needs_review')).toHaveLength(1);
    expect(await deliveriesOf(second.id, 'cmr.approved')).toHaveLength(0);
    await expectValidChain(second.id);
  });

  it('identical page bytes as an earlier record -> DUPLICATE_SUSPECTED (sha256), even for another order', async () => {
    const dup = await run('pod-unsigned-100004', 0, [page(101)]);
    expect(dup.row.flagCodes).toContain('DUPLICATE_SUSPECTED');
    const flag = (dup.row.flags as { code: string; params?: { publicId?: string } }[]).find((f) => f.code === 'DUPLICATE_SUSPECTED');
    expect(flag?.params?.publicId).toBe(clean.publicId);
    expect(dup.row.reviewStatus).toBe('NEEDS_REVIEW');
  });

  it('pod-reservations-100008 -> NEEDS_REVIEW with RESERVATIONS_DELIVERY and DATA_MISMATCH (9 vs 10 packages)', async () => {
    const r = await run('pod-reservations-100008', 103);
    expect(r.row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(r.row.matchStatus).toBe('MATCHED');
    expect(flagCodes(r.row)).toEqual(['DATA_MISMATCH', 'RESERVATIONS_DELIVERY']);
    const mismatch = (r.row.flags as { code: string; field?: string }[]).find((f) => f.code === 'DATA_MISMATCH');
    expect(mismatch?.field).toBe('goods.packagesTotal');
    // the conflicting field is capped at 0.5 in the stored version (FR-B-15)
    const version = await db.cmrVersion.findFirstOrThrow({ where: { cmrId: r.id, versionNo: 1 } });
    expect(cmrFieldsSchema.parse(version.data).goods[0]!.packages.confidence).toBeLessThanOrEqual(0.5);
    expect(await deliveriesOf(r.id, 'cmr.needs_review')).toHaveLength(1);
    await expectValidChain(r.id);
  });

  it('pod-unsigned-100004 -> NEEDS_REVIEW with the blocking POD_INCOMPLETE', async () => {
    const r = await run('pod-unsigned-100004', 104);
    expect(r.row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(r.row.flagCodes).toContain('POD_INCOMPLETE');
    expect((r.row.flags as { code: string; severity: string }[]).find((f) => f.code === 'POD_INCOMPLETE')?.severity).toBe('block');
    await expectValidChain(r.id);
  });

  it('not-a-cmr -> NOT_A_CMR (block) in review', async () => {
    const r = await run('not-a-cmr', 105);
    expect(r.row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(r.row.flagCodes).toContain('NOT_A_CMR');
    expect(r.row.flagCodes).not.toContain('POD_INCOMPLETE');
    await expectValidChain(r.id);
  });

  it('pod-noref-unmatched -> ORDER_UNMATCHED (block)', async () => {
    const r = await run('pod-noref-unmatched', 106);
    expect(r.row.matchStatus).toBe('UNMATCHED');
    expect(r.row.orderId).toBeNull();
    expect(r.row.flagCodes).toContain('ORDER_UNMATCHED');
    expect(r.row.reviewStatus).toBe('NEEDS_REVIEW');
    await expectValidChain(r.id);
  });

  it('pod-noref-suggested -> ORDER_SUGGESTED with a scored candidate in [0.5, 0.8)', async () => {
    const r = await run('pod-noref-suggested', 107);
    expect(r.row.matchStatus).toBe('SUGGESTED');
    expect(r.row.flagCodes).toContain('ORDER_SUGGESTED');
    expect(r.row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(r.row.orderId).toBeNull();
    const cands = r.row.matchCandidates as { dsvOrderId: string; score: number }[];
    expect(cands.length).toBeGreaterThanOrEqual(1);
    expect(cands[0]!.dsvOrderId).toBe('DSV-RD-2026-100002');
    expect(r.row.matchScore!).toBeGreaterThanOrEqual(0.5);
    expect(r.row.matchScore!).toBeLessThan(0.8);
    await expectValidChain(r.id);
  });

  it('pickup-loading-res-100005 -> NEEDS_REVIEW with RESERVATIONS_LOADING', async () => {
    const r = await run('pickup-loading-res-100005', 108);
    expect(r.row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(r.row.flagCodes).toContain('RESERVATIONS_LOADING');
  });

  it('partial -> EXTRACTION_PARTIAL, every stored leaf <= 0.5 (D-04)', async () => {
    const r = await run('partial', 109);
    expect(r.row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(r.row.flagCodes).toContain('EXTRACTION_PARTIAL');
    const version = await db.cmrVersion.findFirstOrThrow({ where: { cmrId: r.id, versionNo: 1 } });
    const leaves = listLeaves(cmrFieldsSchema.parse(version.data));
    expect(leaves.length).toBeGreaterThan(30);
    for (const l of leaves) expect(l.field.confidence, l.path).toBeLessThanOrEqual(0.5);
    await expectValidChain(r.id);
  });

  it('a REJECTED earlier record does not make a later upload a duplicate', async () => {
    const first = await run('pod-legacy-100003', 110);
    await rejectRecord(first.id, { username: 'decideclerk' }, 'Wrong document, please rescan', db);
    expect((await load(first.id)).reviewStatus).toBe('REJECTED');
    const again = await run('pod-legacy-100003', 111);
    expect(again.row.flagCodes).not.toContain('DUPLICATE_SUSPECTED');
    await expectValidChain(first.id);
    await expectValidChain(again.id);
  });
});

describe('re-evaluation inside the kernel (office edits reuse decideInTx)', () => {
  /** What an office edit does: a new version of the same data, evaluated by the same step. */
  async function reevaluate(
    cmrId: string,
    actor: Parameters<typeof mutate>[1],
    edit: (d: ReturnType<typeof cmrFieldsSchema.parse>) => void,
    reason: 'office_edit',
  ) {
    return mutate(
      cmrId,
      actor,
      async (ctx) => {
        const data = cmrFieldsSchema.parse(ctx.current!.data);
        edit(data);
        const d = await decideInTx(ctx, { data, parseStatus: 'ok', reason });
        return {
          version: { data: d.data, reason },
          events: [{ type: 'office_edit', payload: { test: true } }, ...d.events],
          projection: d.projection,
          webhooks: d.webhooks,
        };
      },
      { db },
    );
  }

  const clerk = { kind: 'office_user' as const, label: 'decideclerk' };

  it('a clean record is never approved by re-evaluation: an office edit keeps it in review', async () => {
    const base = await run('pod-noref-unmatched', 121);
    expect(base.row.reviewStatus).toBe('NEEDS_REVIEW');
    await reevaluate(
      base.id,
      clerk,
      (d) => {
        d.otherIndications.dsvOrderRef = { value: 'DSV-RD-2026-100010', confidence: 1, source: 'office' };
        d.consignee.name = { value: 'Isarland Wohnen Test GmbH', confidence: 1, source: 'office' };
        d.goods[0]!.packages = { value: 16, confidence: 1, source: 'office' };
        d.goods[0]!.grossWeightKg = { value: 6400, confidence: 1, source: 'office' };
      },
      'office_edit',
    );
    const row = await load(base.id);
    expect(row.matchStatus).toBe('MATCHED');
    expect(row.flags).toEqual([]);
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(row.decidedBy).toBeNull();
    expect((await eventsOf(base.id)).filter((e) => e.type === 'approved')).toHaveLength(0);
    expect(await deliveriesOf(base.id, 'cmr.approved')).toHaveLength(0);
    await expectValidChain(base.id);
  });

  it('a legacy record approved by the system (before 2026-11-03) is reverted by the next re-evaluation', async () => {
    const base = await run('pod-clean-100002', 122);
    // Simulate the old behaviour: the projection says APPROVED by the system.
    await db.$executeRawUnsafe(
      `UPDATE "CmrRecord" SET "reviewStatus" = 'APPROVED', "decidedBy" = 'system', "decidedAt" = now() WHERE id = '${base.id}'`,
    );
    await reevaluate(base.id, clerk, (d) => {
      d.goods[0]!.packages = { value: 15, confidence: 1, source: 'office' };
    }, 'office_edit');
    const reverted = await load(base.id);
    expect(reverted.reviewStatus).toBe('NEEDS_REVIEW');
    expect(reverted.decidedBy).toBeNull();
    expect(reverted.decidedAt).toBeNull();
    const evs = await eventsOf(base.id);
    const added = evs.filter((e) => e.type === 'flag_added').at(-1)!;
    expect(added.payload).toMatchObject({ reason: 'system_approval_reverted' });
    expect(added.actor).toMatchObject({ kind: 'system' });
    expect(evs.filter((e) => e.type === 'approved')).toHaveLength(0);
    await expectValidChain(base.id);
  });

  it('a clerk decision is sticky: re-evaluation refreshes flags but never changes the decision', async () => {
    const r = await run('pod-reservations-100008', 130);
    expect(r.row.reviewStatus).toBe('NEEDS_REVIEW');
    await approveRecord(r.id, { username: 'decideclerk' }, undefined, db);
    const before = await load(r.id);
    expect(before).toMatchObject({ reviewStatus: 'APPROVED', decidedBy: 'office' });

    await reevaluate(r.id, { kind: 'office_user', label: 'decideclerk' }, (d) => {
      d.goods[0]!.packages = { value: 7, confidence: 1, source: 'office' };
    }, 'office_edit');
    const after = await load(r.id);
    expect(after.reviewStatus).toBe('APPROVED');
    expect(after.decidedBy).toBe('office');
    expect(after.decidedAt?.getTime()).toBe(before.decidedAt?.getTime());
    expect(after.flagCodes).toContain('DATA_MISMATCH'); // flags are still refreshed
    const evs = await eventsOf(r.id);
    expect(evs.filter((e) => e.type === 'approved')).toHaveLength(1);
    expect(evs.filter((e) => e.type === 'flag_added')).toHaveLength(0);
    await expectValidChain(r.id);
  });

  it('a clerk rejection is sticky too', async () => {
    const r = await run('pod-unsigned-100004', 131);
    await rejectRecord(r.id, { username: 'decideclerk' }, 'Not signed, rescan needed', db);
    await reevaluate(r.id, { kind: 'office_user', label: 'decideclerk' }, () => undefined, 'office_edit');
    expect(await load(r.id)).toMatchObject({ reviewStatus: 'REJECTED', decidedBy: 'office' });
  });

  it('a manually chosen order counts as MATCHED but never as an exact reference (never approved)', async () => {
    const r = await run('pod-noref-suggested', 132);
    const order = await db.order.findUniqueOrThrow({ where: { dsvOrderId: 'DSV-RD-2026-100002' } });
    await mutate(
      r.id,
      { kind: 'office_user', label: 'decideclerk' },
      async (ctx) => {
        const data = cmrFieldsSchema.parse(ctx.current!.data);
        const d = await decideInTx(ctx, { data, parseStatus: 'ok', reason: 'office_edit', manualOrderId: order.id });
        return { version: { data: d.data, reason: 'office_edit' }, events: [{ type: 'office_edit', payload: {} }, ...d.events], projection: d.projection, webhooks: d.webhooks };
      },
      { db },
    );
    const row = await load(r.id);
    expect(row.matchStatus).toBe('MATCHED');
    expect(row.orderId).toBe(order.id);
    expect(row.flagCodes).not.toContain('ORDER_SUGGESTED');
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
  });
});
