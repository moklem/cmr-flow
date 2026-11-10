import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import type { ActorInput } from '@/lib/cmr/actors';
import { approveRecord, rejectRecord } from '@/lib/cmr/review';
import { createCmr, mutate } from '@/lib/cmr/service';
import type { MutationPlan } from '@/lib/cmr/kernel-types';
import { captureInput, TEST_URL } from './helpers';

// SPEC 24.4 / T-r7w-01: approval is always human. The kernel refuses any plan that approves,
// appends an 'approved' event or emits cmr.approved unless the actor is an office user.

process.env.DATABASE_URL = TEST_URL;

const db = createPrismaClient(TEST_URL, 8);
const SYSTEM: ActorInput = { kind: 'system', label: 'system' };
const API: ActorInput = { kind: 'api_client', label: 'guard-erp' };
const FIELD: ActorInput = { kind: 'field_user', label: 'Test Driver', deviceId: 'dev-guard', locale: 'en' };

let subId = '';

beforeAll(async () => {
  const sub = await db.webhookSubscription.create({
    data: { url: 'https://example.invalid/guard', events: ['cmr.approved', 'cmr.needs_review'], secret: 'guard-secret' },
  });
  subId = sub.id;
});

afterAll(async () => {
  await db.webhookDelivery.deleteMany({ where: { subscriptionId: subId } });
  await db.webhookSubscription.delete({ where: { id: subId } });
  await db.$disconnect();
});

async function reviewable() {
  const { record } = await createCmr(captureInput(), { db });
  await mutate(
    record.id,
    SYSTEM,
    () => ({ events: [], projection: { reviewStatus: 'NEEDS_REVIEW', flagCodes: [] } }),
    { db },
  );
  return record;
}

const flagEvent = { type: 'flag_added', payload: { reason: 'test' } };
const approvedWebhook = { event: 'cmr.approved', data: { test: true } };

const PLANS: { name: string; plan: MutationPlan }[] = [
  {
    name: 'a projection that sets reviewStatus APPROVED',
    plan: { events: [flagEvent], projection: { reviewStatus: 'APPROVED', decidedBy: 'system' } },
  },
  { name: "an 'approved' event", plan: { events: [{ type: 'approved', payload: { by: 'system' } }] } },
  {
    name: "an 'approved' event flagged asSystem",
    plan: { events: [{ type: 'approved', payload: { by: 'system' }, asSystem: true }] },
  },
  { name: 'a cmr.approved webhook', plan: { events: [flagEvent], webhooks: [approvedWebhook] } },
];

describe('kernel approval guard (SPEC 24.4)', () => {
  for (const [label, actor] of [
    ['system', SYSTEM],
    ['field_user', FIELD],
  ] as const) {
    for (const { name, plan } of PLANS) {
      it(`${label} actor cannot run ${name}; nothing is written`, async () => {
        const rec = await reviewable();
        const before = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });

        await expect(mutate(rec.id, actor, () => plan, { db })).rejects.toThrow(/only an office user/);

        const after = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
        expect(after.headSeq).toBe(before.headSeq);
        expect(after.headHash).toBe(before.headHash);
        expect(after.reviewStatus).toBe('NEEDS_REVIEW');
        expect(after.decidedBy).toBeNull();
        expect(await db.webhookDelivery.count({ where: { cmrId: rec.id } })).toBe(0);
        const approved = await db.auditEvent.count({ where: { cmrId: rec.id, type: 'approved' } });
        expect(approved).toBe(0);
      });
    }
  }

  it('non-approving system plans still work (flags, needs_review, revert events)', async () => {
    const rec = await reviewable();
    const res = await mutate(
      rec.id,
      SYSTEM,
      () => ({
        events: [flagEvent],
        projection: { flagCodes: ['LOW_CONFIDENCE'] },
        webhooks: [{ event: 'cmr.needs_review', data: { test: true } }],
      }),
      { db },
    );
    expect(res.noop).toBeFalsy();
  });

  it('an office user can still approve: APPROVED, decidedBy office, exactly one cmr.approved', async () => {
    const rec = await reviewable();
    const res = await approveRecord(rec.id, { username: 'guard_clerk' }, 'checked', db);
    expect(res).toMatchObject({ reviewStatus: 'APPROVED', decidedBy: 'office', changed: true });
    const events = await db.auditEvent.findMany({ where: { cmrId: rec.id, type: 'approved' } });
    expect(events).toHaveLength(1);
    const deliveries = await db.webhookDelivery.findMany({ where: { cmrId: rec.id, subscriptionId: subId } });
    expect(deliveries.filter((d) => d.event === 'cmr.approved')).toHaveLength(1);
  });

  describe('api_client actor (D-13, SPEC 24.11)', () => {
    it('can run every approving plan', async () => {
      for (const { plan } of PLANS) {
        const rec = await reviewable();
        const res = await mutate(rec.id, API, () => plan, { db });
        expect(res.noop).toBeFalsy();
      }
    });

    it('approveRecord as api_client: APPROVED, decidedBy office, event actor kind api_client and by api', async () => {
      const rec = await reviewable();
      const res = await approveRecord(rec.id, { username: 'guard-erp', kind: 'api_client' }, 'ok via api', db);
      expect(res).toMatchObject({ reviewStatus: 'APPROVED', decidedBy: 'office', changed: true });
      const events = await db.auditEvent.findMany({ where: { cmrId: rec.id, type: 'approved' } });
      expect(events).toHaveLength(1);
      expect(events[0]?.actor).toMatchObject({ kind: 'api_client' });
      expect(events[0]?.payload).toMatchObject({ by: 'api', note: 'ok via api' });
      const profile = await db.actorProfile.findUniqueOrThrow({
        where: { id: (events[0]?.actor as { ref: string }).ref },
      });
      expect(profile.kind).toBe('api_client');
      expect(profile.label).toBe('guard-erp');
    });

    it('a clerk approval still records by office and actor kind office_user', async () => {
      const rec = await reviewable();
      await approveRecord(rec.id, { username: 'guard_clerk' }, undefined, db);
      const ev = await db.auditEvent.findFirstOrThrow({ where: { cmrId: rec.id, type: 'approved' } });
      expect(ev.actor).toMatchObject({ kind: 'office_user' });
      expect(ev.payload).toMatchObject({ by: 'office' });
    });

    it('approveRecord as api_client on a blocking flag throws BLOCKING_FLAGS and writes nothing', async () => {
      const rec = await reviewable();
      await mutate(
        rec.id,
        SYSTEM,
        () => ({ events: [flagEvent], projection: { flagCodes: ['POD_INCOMPLETE'] } }),
        { db },
      );
      const before = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
      await expect(
        approveRecord(rec.id, { username: 'guard-erp', kind: 'api_client' }, undefined, db),
      ).rejects.toMatchObject({ status: 422, code: 'BLOCKING_FLAGS' });
      const after = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
      expect(after.headSeq).toBe(before.headSeq);
      expect(after.reviewStatus).toBe('NEEDS_REVIEW');
    });

    it('rejectRecord as api_client needs a reason and records by api', async () => {
      const rec = await reviewable();
      await expect(
        rejectRecord(rec.id, { username: 'guard-erp', kind: 'api_client' }, 'no', db),
      ).rejects.toMatchObject({ status: 422, code: 'REASON_REQUIRED' });
      await rejectRecord(rec.id, { username: 'guard-erp', kind: 'api_client' }, 'Illegible stamp', db);
      const ev = await db.auditEvent.findFirstOrThrow({ where: { cmrId: rec.id, type: 'rejected' } });
      expect(ev.actor).toMatchObject({ kind: 'api_client' });
      expect(ev.payload).toMatchObject({ by: 'api', reason: 'Illegible stamp' });
    });
  });
});
