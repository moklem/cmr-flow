import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { QUEUES } from '@/lib/jobs/queues';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { createCmr, mutate } from '@/lib/cmr/service';
import { captureInput, TEST_URL } from './helpers';

process.env.DATABASE_URL = TEST_URL;

const db = createPrismaClient(TEST_URL, 10);
const OFFICE = { kind: 'office_user', label: 'clerk-2' } as const;

async function counts(cmrId: string) {
  const [events, versions, deliveries] = await Promise.all([
    db.auditEvent.count({ where: { cmrId } }),
    db.cmrVersion.count({ where: { cmrId } }),
    db.webhookDelivery.count({ where: { cmrId } }),
  ]);
  return { events, versions, deliveries };
}

describe('mutate() outbox, jobs and idempotency (T-01-19)', () => {
  let subActive: string;

  beforeAll(async () => {
    await getBoss();
    subActive = (
      await db.webhookSubscription.create({
        data: { url: 'https://example.invalid/hook', events: ['cmr.needs_review'], secret: 's3cret-test', active: true },
      })
    ).id;
    // inactive and non-matching subscriptions must not receive rows
    await db.webhookSubscription.create({
      data: { url: 'https://example.invalid/off', events: ['cmr.needs_review'], secret: 'x', active: false },
    });
    await db.webhookSubscription.create({
      data: { url: 'https://example.invalid/other', events: ['cmr.approved'], secret: 'y', active: true },
    });
  });

  afterAll(async () => {
    await (await getBoss()).stop({ graceful: false });
    await db.$disconnect();
  });

  it('inserts exactly one WebhookDelivery with the exact body for the matching active subscription', async () => {
    const { record } = await createCmr(captureInput(), { db });
    const notify = vi.fn();
    const res = await mutate(
      record.id,
      OFFICE,
      () => ({
        events: [{ type: 'extracted', payload: {} }],
        webhooks: [{ event: 'cmr.needs_review', data: { publicId: record.publicId, city: 'Łódź' } }],
      }),
      { db, notify },
    );
    const rows = await db.webhookDelivery.findMany({ where: { cmrId: record.id } });
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.subscriptionId).toBe(subActive);
    expect(row.event).toBe('cmr.needs_review');
    expect(row.attempts).toBe(0);
    expect(row.deliveredAt).toBeNull();
    expect(row.nextAttemptAt).not.toBeNull();
    const body = JSON.parse(row.body!) as { id: string; type: string; occurredAt: string; data: unknown };
    expect(body.type).toBe('cmr.needs_review');
    expect(body.data).toMatchObject({ publicId: record.publicId, city: 'Łódź' });
    expect(body.data).toMatchObject({
      cmrId: record.id,
      dsvOrderId: null,
      orderId: null,
      podStatus: null,
      origin: 'PAPER',
      captureMoment: 'DELIVERY_POD',
      podComplete: false,
      stage: 'CAPTURED',
      flagCodes: [],
      headSeq: res.headSeq,
      headHash: res.headHash,
    });
    expect(res.deliveryIds).toEqual([row.id]);
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith([row.id]));
    expect(body.id.length).toBeGreaterThan(20);
    expect(new Date(body.occurredAt).toISOString()).toBe(body.occurredAt);
    expect(row.payload).toEqual(body.data);
  });

  it('writes nothing at all when the decision function throws', async () => {
    const { record } = await createCmr(captureInput(), { db });
    const before = await counts(record.id);
    const bossBefore = await (await getBoss()).findJobs(QUEUES.route, { key: record.id });

    await expect(
      mutate(
        record.id,
        OFFICE,
        () => {
          throw new Error('decision failed');
        },
        { db },
      ),
    ).rejects.toThrow('decision failed');
    expect(await counts(record.id)).toEqual(before);
    expect(await db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } })).toMatchObject({
      headSeq: 1,
      currentVersion: 0,
    });
    expect(await (await getBoss()).findJobs(QUEUES.route, { key: record.id })).toHaveLength(bossBefore.length);
  });

  it('rolls everything back when a later step fails inside the transaction', async () => {
    const { record } = await createCmr(captureInput(), { db });
    const before = await counts(record.id);
    // an unknown queue name makes boss.send fail AFTER version, events and outbox rows were written
    await expect(
      mutate(
        record.id,
        OFFICE,
        () => ({
          version: { data: { a: 1 }, reason: 'office_edit' },
          events: [{ type: 'office_edit', payload: {} }],
          webhooks: [{ event: 'cmr.needs_review', data: { x: 1 } }],
          jobs: [{ queue: 'no-such-queue' as never, data: { cmrId: record.id } }],
        }),
        { db },
      ),
    ).rejects.toThrow();
    expect(await counts(record.id)).toEqual(before);
    expect(await db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } })).toMatchObject({
      headSeq: 1,
      currentVersion: 0,
    });
    expect((await verifyRecord(record.id, db)).valid).toBe(true);
  });

  it('enqueues jobs in the same transaction', async () => {
    const { record } = await createCmr(captureInput(), { db });
    await mutate(
      record.id,
      OFFICE,
      () => ({
        events: [{ type: 'extracted', payload: {} }],
        jobs: [{ queue: QUEUES.route, data: { cmrId: record.id }, options: { singletonKey: record.id } }],
      }),
      { db },
    );
    const jobs = await (await getBoss()).findJobs(QUEUES.route, { key: record.id });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.data).toEqual({ cmrId: record.id });
  });

  it('the same eventKey twice replays and writes nothing the second time', async () => {
    const { record } = await createCmr(captureInput(), { db });
    const plan = () => ({
      version: { data: { v: 1 }, reason: 'extracted' as const },
      events: [{ type: 'extracted', payload: {} }],
      webhooks: [{ event: 'cmr.needs_review', data: { k: 1 } }],
    });
    const first = await mutate(record.id, OFFICE, plan, { db, notify: vi.fn(), eventKey: 'extract:job-1:' + record.id });
    expect(first.replayed).toBe(false);
    const afterFirst = await counts(record.id);

    const notify = vi.fn();
    const second = await mutate(record.id, OFFICE, plan, { db, notify, eventKey: 'extract:job-1:' + record.id });
    expect(second).toMatchObject({ replayed: true, headSeq: first.headSeq, headHash: first.headHash });
    expect(second.deliveryIds).toEqual([]);
    expect(first.deliveryIds).toHaveLength(1);
    expect(notify).not.toHaveBeenCalled();
    expect(await counts(record.id)).toEqual(afterFirst);
  });

  it('caller extras survive and computed keys win over caller data', async () => {
    const { record } = await createCmr(captureInput(), { db });
    await mutate(
      record.id,
      OFFICE,
      () => ({
        events: [{ type: 'extracted', payload: {} }],
        webhooks: [{ event: 'cmr.needs_review', data: { reason: 'r1', podStatus: 'APPROVED', publicId: 'spoofed' } }],
      }),
      { db, notify: vi.fn() },
    );
    const row = await db.webhookDelivery.findFirstOrThrow({ where: { cmrId: record.id } });
    const data = (JSON.parse(row.body!) as { data: Record<string, unknown> }).data;
    expect(data.reason).toBe('r1');
    expect(data.publicId).toBe(record.publicId);
    expect(data.podStatus).toBeNull();
  });

  it('a failing notify never fails the mutation', async () => {
    const { record } = await createCmr(captureInput(), { db });
    const notify = vi.fn().mockRejectedValue(new Error('boss down'));
    const res = await mutate(
      record.id,
      OFFICE,
      () => ({
        events: [{ type: 'extracted', payload: {} }],
        webhooks: [{ event: 'cmr.needs_review', data: {} }],
      }),
      { db, notify },
    );
    expect(res.deliveryIds).toHaveLength(1);
    await vi.waitFor(() => expect(notify).toHaveBeenCalled());
  });

  it('stores routeCheck and routeVerdict, and null clears routeCheck', async () => {
    const { record } = await createCmr(captureInput(), { db });
    await mutate(
      record.id,
      OFFICE,
      () => ({
        events: [{ type: 'route_checked', payload: {} }],
        projection: { routeCheck: { x: 1 }, routeVerdict: 'DIGITAL_OK' },
      }),
      { db },
    );
    expect(await db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } })).toMatchObject({
      routeCheck: { x: 1 },
      routeVerdict: 'DIGITAL_OK',
    });
    await mutate(
      record.id,
      OFFICE,
      () => ({ events: [{ type: 'route_checked', payload: {} }], projection: { routeCheck: null, routeVerdict: null } }),
      { db },
    );
    const cleared = await db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } });
    expect(cleared.routeCheck).toBeNull();
    expect(cleared.routeVerdict).toBeNull();
  });

  it('parallel calls with the same eventKey apply exactly once', async () => {
    const { record } = await createCmr(captureInput(), { db });
    const key = 'race:' + record.id;
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        mutate(record.id, OFFICE, () => ({ events: [{ type: 'office_edit', payload: {} }] }), { db, eventKey: key }),
      ),
    );
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await db.auditEvent.count({ where: { cmrId: record.id } })).toBe(2);
  });
});
