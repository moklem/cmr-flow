import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { approveRecord, rejectRecord } from '@/lib/cmr/review';
import { backfillPodStatus } from '@/lib/cmr/pod-recompute';
import { createCmr, mutate } from '@/lib/cmr/service';
import type { CaptureMoment } from '@/generated/prisma/enums';
import { captureInput, TEST_URL } from './helpers';

// FR-X-02 / T-02-09, T-02-10, T-02-11: Order.podStatus is recomputed inside mutate().

process.env.DATABASE_URL = TEST_URL;

const db = createPrismaClient(TEST_URL, 12);
const SYSTEM = { kind: 'system', label: 'system' } as const;
const CLERK = { username: 'pod-clerk' };
const suffix = randomBytes(4).toString('hex');

const orderIds: string[] = [];
let subId = '';
let seq = 0;

async function newOrder() {
  const o = await db.order.create({
    data: {
      dsvOrderId: `DSV-POD-${suffix}-${++seq}`,
      sender: {},
      consignee: {},
      carrier: {},
      takingOverPlace: {},
      deliveryPlace: {},
      plannedPickupDate: new Date('2026-11-12T08:00:00Z'),
      goods: [],
    },
  });
  orderIds.push(o.id);
  return o;
}

async function linked(orderId: string, moment: CaptureMoment = 'DELIVERY_POD', flagCodes: string[] = []) {
  const { record } = await createCmr(captureInput({ moment }), { db });
  await mutate(
    record.id,
    SYSTEM,
    () => ({ events: [], projection: { orderId, reviewStatus: 'NEEDS_REVIEW', flagCodes } }),
    { db, notify: vi.fn() },
  );
  return record;
}

const podStatus = async (orderId: string) => (await db.order.findUniqueOrThrow({ where: { id: orderId } })).podStatus;
const approve = (id: string) => approveRecord(id, CLERK, undefined, db);
const reject = (id: string) => rejectRecord(id, CLERK, 'not legible enough', db);

beforeAll(async () => {
  await getBoss();
  subId = (
    await db.webhookSubscription.create({
      data: { url: 'https://example.invalid/pod', events: ['cmr.approved', 'cmr.rejected'], secret: 'pod-secret' },
    })
  ).id;
});

afterAll(async () => {
  await db.webhookDelivery.deleteMany({ where: { subscriptionId: subId } });
  await db.webhookSubscription.delete({ where: { id: subId } });
  await db.cmrRecord.updateMany({ where: { orderId: { in: orderIds } }, data: { orderId: null } });
  await db.order.deleteMany({ where: { id: { in: orderIds } } });
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('Order.podStatus inside mutate()', () => {
  it('goes NONE -> CAPTURED -> APPROVED -> NONE with the delivery proof decisions', async () => {
    const order = await newOrder();
    expect(await podStatus(order.id)).toBe('NONE');
    const pod = await linked(order.id);
    expect(await podStatus(order.id)).toBe('CAPTURED');

    await approve(pod.id);
    expect(await podStatus(order.id)).toBe('APPROVED');

    await reject(pod.id);
    expect(await podStatus(order.id)).toBe('NONE');
  });

  it('a reject falls back to CAPTURED when another delivery proof exists', async () => {
    const order = await newOrder();
    const a = await linked(order.id);
    const b = await linked(order.id);
    await approve(a.id);
    expect(await podStatus(order.id)).toBe('APPROVED');
    await reject(a.id);
    expect(await podStatus(order.id)).toBe('CAPTURED');
    await reject(b.id);
    expect(await podStatus(order.id)).toBe('NONE');
  });

  it('a reopen to NEEDS_REVIEW gives CAPTURED again', async () => {
    const order = await newOrder();
    const pod = await linked(order.id);
    await approve(pod.id);
    expect(await podStatus(order.id)).toBe('APPROVED');
    await mutate(
      pod.id,
      SYSTEM,
      () => ({ events: [{ type: 'flag_added', payload: {} }], projection: { reviewStatus: 'NEEDS_REVIEW' } }),
      { db, notify: vi.fn() },
    );
    expect(await podStatus(order.id)).toBe('CAPTURED');
  });

  it('approving a PICKUP record leaves podStatus unchanged', async () => {
    const order = await newOrder();
    const pickup = await linked(order.id, 'PICKUP');
    expect(await podStatus(order.id)).toBe('NONE');
    await approve(pickup.id);
    expect(await podStatus(order.id)).toBe('NONE');

    await linked(order.id);
    expect(await podStatus(order.id)).toBe('CAPTURED');
    const pickup2 = await linked(order.id, 'PICKUP');
    await approve(pickup2.id);
    expect(await podStatus(order.id)).toBe('CAPTURED');
  });

  it('an approved proof with a blocking flag stays CAPTURED', async () => {
    const order = await newOrder();
    const pod = await linked(order.id);
    await approve(pod.id);
    expect(await podStatus(order.id)).toBe('APPROVED');
    await mutate(
      pod.id,
      SYSTEM,
      () => ({
        events: [{ type: 'flag_added', payload: {} }],
        projection: { flagCodes: ['POD_INCOMPLETE'] },
      }),
      { db, notify: vi.fn() },
    );
    expect(await podStatus(order.id)).toBe('CAPTURED');
  });

  it('relinking a record from order A to order B recomputes both orders', async () => {
    const a = await newOrder();
    const b = await newOrder();
    const pod = await linked(a.id);
    await approve(pod.id);
    expect(await podStatus(a.id)).toBe('APPROVED');
    expect(await podStatus(b.id)).toBe('NONE');

    await mutate(
      pod.id,
      SYSTEM,
      () => ({ events: [{ type: 'order_linked', payload: {} }], projection: { orderId: b.id, reviewStatus: 'NEEDS_REVIEW' } }),
      { db, notify: vi.fn() },
    );
    expect(await podStatus(a.id)).toBe('NONE');
    expect(await podStatus(b.id)).toBe('CAPTURED');
  });

  it('two CMRs of one order mutated concurrently end with the correct status (no lost update)', async () => {
    for (let round = 0; round < 3; round++) {
      const order = await newOrder();
      const a = await linked(order.id);
      const b = await linked(order.id);
      await Promise.all([approve(a.id), approve(b.id)]);
      expect(await podStatus(order.id)).toBe('APPROVED');
      await Promise.all([reject(a.id), reject(b.id)]);
      expect(await podStatus(order.id)).toBe('NONE');
    }
  });

  it('a mutation that fails leaves podStatus untouched (rollback)', async () => {
    const order = await newOrder();
    const pod = await linked(order.id);
    await expect(
      mutate(
        pod.id,
        { kind: 'office_user', label: 'pod-clerk' },
        () => ({
          events: [{ type: 'approved', payload: {} }],
          projection: { reviewStatus: 'APPROVED', decidedBy: 'office' },
          jobs: [{ queue: 'no-such-queue' as never, data: {} }],
        }),
        { db, notify: vi.fn() },
      ),
    ).rejects.toThrow();
    expect(await podStatus(order.id)).toBe('CAPTURED');
    expect((await db.cmrRecord.findUniqueOrThrow({ where: { id: pod.id } })).reviewStatus).toBe('NEEDS_REVIEW');
  });

  it('the webhook payload carries the recomputed podStatus and dsvOrderId', async () => {
    const order = await newOrder();
    const pod = await linked(order.id);
    await approve(pod.id);
    const row = await db.webhookDelivery.findFirstOrThrow({ where: { cmrId: pod.id, event: 'cmr.approved' } });
    const data = (JSON.parse(row.body!) as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      orderId: order.id,
      dsvOrderId: order.dsvOrderId,
      podStatus: 'APPROVED',
      podComplete: false,
      reviewStatus: 'APPROVED',
      decidedBy: 'office',
    });
  });

  it('backfillPodStatus repairs a stale status', async () => {
    const order = await newOrder();
    const pod = await linked(order.id);
    await approve(pod.id);
    await db.order.update({ where: { id: order.id }, data: { podStatus: 'NONE' } });
    await backfillPodStatus(db);
    expect(await podStatus(order.id)).toBe('APPROVED');
  });
});
