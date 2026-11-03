import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import type { ActorInput } from '@/lib/cmr/actors';
import { approveRecord } from '@/lib/cmr/review';
import { createCmr, mutate } from '@/lib/cmr/service';
import type { MutationPlan } from '@/lib/cmr/kernel-types';
import { captureInput, TEST_URL } from './helpers';

// SPEC 24.4 / T-r7w-01: approval is always human. The kernel refuses any plan that approves,
// appends an 'approved' event or emits cmr.approved unless the actor is an office user.

process.env.DATABASE_URL = TEST_URL;

const db = createPrismaClient(TEST_URL, 8);
const SYSTEM: ActorInput = { kind: 'system', label: 'system' };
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
});
