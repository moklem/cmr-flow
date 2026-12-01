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
// These tests exercise the clerk flow: automatic approval is switched off here (SPEC 24.15 is in auto-approve.test.ts).
process.env.AUTO_APPROVE_MIN_MATCH = '2';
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

  it('pod-clean-100002 -> NEEDS_REVIEW (automatic approval switched off here), MATCHED by exact ref, one cmr.needs_review row', async () => {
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

  it('a record approved by the system is reopened by an office edit that changes a value (SPEC 24.9, 24.15)', async () => {
    const base = await run('pod-clean-100002', 122);
    // Simulate the system approval (the automatic rule is switched off in this file).
    await db.$executeRawUnsafe(
      `UPDATE "CmrRecord" SET "reviewStatus" = 'APPROVED', "decidedBy" = 'system', "decidedAt" = now() WHERE id = '${base.id}'`,
    );
    await reevaluate(base.id, clerk, (d) => {
      d.goods[0]!.packages = { value: 15, confidence: 1, source: 'office' };
    }, 'office_edit');
    const reopened = await load(base.id);
    expect(reopened.reviewStatus).toBe('NEEDS_REVIEW');
    expect(reopened.decidedBy).toBeNull();
    expect(reopened.decidedAt).toBeNull();
    const evs = await eventsOf(base.id);
    const ev = evs.filter((e) => e.type === 'reopened').at(-1)!;
    expect(ev.payload).toMatchObject({ previousDecision: 'APPROVED', previousDecidedBy: 'system' });
    expect(evs.filter((e) => e.type === 'approved')).toHaveLength(0);
    await expectValidChain(base.id);
  });

  it('a system approval stays when a re-evaluation changes nothing that matters', async () => {
    const base = await run('pod-clean-100002', 123);
    // Earlier records of the same order would make the re-evaluation a suspected duplicate (a hard stop).
    await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "reviewStatus" = 'REJECTED' WHERE id <> '${base.id}'`);
    await db.$executeRawUnsafe(
      `UPDATE "CmrRecord" SET "reviewStatus" = 'APPROVED', "decidedBy" = 'system', "decidedAt" = now() WHERE id = '${base.id}'`,
    );
    await reevaluate(base.id, clerk, () => undefined, 'office_edit');
    const row = await load(base.id);
    expect(row).toMatchObject({ reviewStatus: 'APPROVED', decidedBy: 'system' });
    expect((await eventsOf(base.id)).filter((e) => e.type === 'reopened')).toHaveLength(0);
  });

  describe('a clerk decision after re-evaluation (SPEC 24.9)', () => {
    const typesOf = async (id: string) => (await eventsOf(id)).map((e) => e.type);
    const countOf = (id: string, event: string) => db.webhookDelivery.count({ where: { cmrId: id, event } });

    it('approved, then a flag-only refresh (no value, order or blocking change): stays APPROVED, no event, no webhook', async () => {
      const r = await run('pod-reservations-100008', 130);
      await approveRecord(r.id, { username: 'decideclerk' }, undefined, db);
      const before = await load(r.id);
      expect(before).toMatchObject({ reviewStatus: 'APPROVED', decidedBy: 'office' });
      const eventsBefore = (await eventsOf(r.id)).length;
      // Simulate stale flags: the re-evaluation must put them back without touching the decision.
      await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "flags" = '[]'::jsonb, "flagCodes" = '{}' WHERE id = '${r.id}'`);

      await reevaluate(r.id, clerk, () => undefined, 'office_edit');
      const after = await load(r.id);
      expect(after.reviewStatus).toBe('APPROVED');
      expect(after.decidedBy).toBe('office');
      expect(after.decidedAt?.getTime()).toBe(before.decidedAt?.getTime());
      expect(after.flagCodes).toEqual(expect.arrayContaining(['DATA_MISMATCH', 'RESERVATIONS_DELIVERY'])); // flags are still refreshed
      const types = await typesOf(r.id);
      expect(types).not.toContain('reopened');
      expect(types.filter((t) => t === 'approved')).toHaveLength(1);
      expect((await eventsOf(r.id)).length).toBe(eventsBefore + 1); // only the test's office_edit event
      expect(await countOf(r.id, 'cmr.needs_review')).toBe(1); // the one from the extraction
      expect(await countOf(r.id, 'cmr.approved')).toBe(1);
      await expectValidChain(r.id);
    });

    it('approved, then a confidence-only change (same value retyped): stays APPROVED', async () => {
      const r = await run('pod-reservations-100008', 133);
      await approveRecord(r.id, { username: 'decideclerk' }, undefined, db);
      await reevaluate(r.id, clerk, (d) => {
        d.consignee.name = { ...d.consignee.name, confidence: 1, source: 'office' };
      }, 'office_edit');
      expect(await load(r.id)).toMatchObject({ reviewStatus: 'APPROVED', decidedBy: 'office' });
      expect(await typesOf(r.id)).not.toContain('reopened');
      expect(await countOf(r.id, 'cmr.needs_review')).toBe(1);
      await expectValidChain(r.id);
    });

    it('approved, then a changed field value: back to NEEDS_REVIEW with a reopened event and cmr.needs_review; approving again emits one new cmr.approved', async () => {
      const r = await run('pod-reservations-100008', 134);
      await approveRecord(r.id, { username: 'decideclerk' }, undefined, db);
      expect(await countOf(r.id, 'cmr.approved')).toBe(1);
      expect(await countOf(r.id, 'cmr.needs_review')).toBe(1);

      await reevaluate(r.id, clerk, (d) => {
        d.goods[0]!.packages = { value: 7, confidence: 1, source: 'office' };
      }, 'office_edit');
      const reopened = await load(r.id);
      expect(reopened.reviewStatus).toBe('NEEDS_REVIEW');
      expect(reopened.decidedBy).toBeNull();
      expect(reopened.decidedAt).toBeNull();
      expect(reopened.flagCodes).toContain('DATA_MISMATCH'); // flags are refreshed too
      const evs = await eventsOf(r.id);
      const ev = evs.filter((e) => e.type === 'reopened');
      expect(ev).toHaveLength(1);
      expect(ev[0]!.actor).toMatchObject({ kind: 'office_user' });
      expect(ev[0]!.payload).toMatchObject({ reasons: ['data_changed'], blockingCodes: [], previousDecision: 'APPROVED', trigger: 'office_edit' });
      expect(evs.filter((e) => e.type === 'approved')).toHaveLength(1);
      expect(await countOf(r.id, 'cmr.needs_review')).toBe(2);
      const hook = (await deliveriesOf(r.id, 'cmr.needs_review')).at(-1)!;
      expect(hook.payload).toMatchObject({ cmrId: r.id, reviewStatus: 'NEEDS_REVIEW' });
      expect(await countOf(r.id, 'cmr.approved')).toBe(1); // no new approval webhook from the edit
      await expectValidChain(r.id);

      // A clerk approves the new data: one more approved event and exactly one more cmr.approved.
      await approveRecord(r.id, { username: 'decideclerk' }, undefined, db);
      expect(await load(r.id)).toMatchObject({ reviewStatus: 'APPROVED', decidedBy: 'office' });
      expect((await eventsOf(r.id)).filter((e) => e.type === 'approved')).toHaveLength(2);
      expect(await countOf(r.id, 'cmr.approved')).toBe(2);
      expect(await countOf(r.id, 'cmr.needs_review')).toBe(2);
      await expectValidChain(r.id);
    });

    it('approved with a blocking flag (no value or order change): reopened for blocking_flag, never kept APPROVED', async () => {
      const r = await run('pod-unsigned-100004', 135);
      expect(r.row.flagCodes).toContain('POD_INCOMPLETE');
      // A record that got into this state before the rule existed: approved while blocked.
      await db.$executeRawUnsafe(
        `UPDATE "CmrRecord" SET "reviewStatus" = 'APPROVED', "decidedBy" = 'office', "decidedAt" = now() WHERE id = '${r.id}'`,
      );
      await reevaluate(r.id, clerk, () => undefined, 'office_edit');
      const row = await load(r.id);
      expect(row.reviewStatus).toBe('NEEDS_REVIEW');
      expect(row.decidedBy).toBeNull();
      const ev = (await eventsOf(r.id)).find((e) => e.type === 'reopened')!;
      expect(ev.payload).toMatchObject({ reasons: ['blocking_flag'], blockingCodes: ['POD_INCOMPLETE'] });
      expect(await countOf(r.id, 'cmr.needs_review')).toBe(2);
      await expectValidChain(r.id);
    });

    it('a clerk rejection is sticky, also against a changed value: no reopened event, no webhook', async () => {
      const r = await run('pod-unsigned-100004', 131);
      await rejectRecord(r.id, { username: 'decideclerk' }, 'Not signed, rescan needed', db);
      await reevaluate(r.id, clerk, () => undefined, 'office_edit');
      expect(await load(r.id)).toMatchObject({ reviewStatus: 'REJECTED', decidedBy: 'office' });
      await reevaluate(r.id, clerk, (d) => {
        d.goods[0]!.packages = { value: 3, confidence: 1, source: 'office' };
      }, 'office_edit');
      expect(await load(r.id)).toMatchObject({ reviewStatus: 'REJECTED', decidedBy: 'office', rejectReason: 'Not signed, rescan needed' });
      expect(await typesOf(r.id)).not.toContain('reopened');
      expect(await countOf(r.id, 'cmr.needs_review')).toBe(1); // only the extraction one
      await expectValidChain(r.id);
    });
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
