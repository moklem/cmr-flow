import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { editFields, linkOrder } from '@/lib/cmr/office-edit';
import { approveRecord, rejectRecord } from '@/lib/cmr/review';
import { createCmr } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import { MockExtractionClient } from '@/lib/extraction/mock';
import { failExtraction, runExtraction } from '@/lib/extraction/pipeline';
import { getBoss } from '@/lib/jobs/boss';
import { FIRING_EVENT_TYPES } from '@/lib/webhooks/events';
import { seedOrders } from '@/prisma/seed-data/orders';
import { captureInput, page, testAttestation, TEST_URL } from './helpers';

// FR-API-03 / FR-X-02 / D-11: every Phase 2 event fires with the enriched payload, the reserved ones
// never fire, and no payload carries personal data or tokens (T-02-23).

process.env.DATABASE_URL = TEST_URL;
process.env.MOCK_LATENCY_MS = '0';
process.env.EXTRACTION_MODE = 'mock';
process.env.CONFIRM_THRESHOLD = '0.85';
// These tests exercise the clerk flow: automatic approval is switched off here (SPEC 24.15 is in auto-approve.test.ts).
process.env.AUTO_APPROVE_MIN_MATCH = '2';

const db = createPrismaClient(TEST_URL, 10);
const client = new MockExtractionClient();
const suffix = randomBytes(4).toString('hex');
const CLERK = { username: `evclerk_${suffix}` };
const DRIVER = `Zelda Evtest ${suffix}`;
const notify = vi.fn();

const BASE_KEYS = [
  'cmrId',
  'publicId',
  'reviewStatus',
  'stage',
  'orderId',
  'dsvOrderId',
  'origin',
  'captureMoment',
  'podStatus',
  'podComplete',
  'flagCodes',
  'headSeq',
  'headHash',
].sort();

const FORBIDDEN_KEYS = [
  'meta',
  'actorName',
  'attestation',
  'contact',
  'statusToken',
  'captureLinkToken',
  'extraction',
  'raw',
];

let activeSub = '';
let inactiveSub = '';
const orderIds: string[] = [];
const cmrIds: string[] = [];
let orderSeq = 0;

async function ownOrder() {
  const [seed] = seedOrders(new Date()).filter((o) => o.dsvOrderId === 'DSV-RD-2026-100002');
  const { dsvOrderId: _drop, ...rest } = seed!;
  void _drop;
  const o = await db.order.create({
    data: {
      ...rest,
      dsvOrderId: `DSV-EVT-${suffix}-${++orderSeq}`,
      // far outside the +-10 day window: only a manual link can ever pick this order
      plannedPickupDate: new Date('2020-01-01T08:00:00Z'),
    },
  });
  orderIds.push(o.id);
  return o;
}

async function capture(scenario: string, seed: number, moment: 'DELIVERY_POD' | 'PICKUP' = 'DELIVERY_POD') {
  // Records of other tests share these seeded orders; do not let them count as duplicates.
  await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "reviewStatus" = 'REJECTED' WHERE "reviewStatus" <> 'REJECTED'`);
  const res = await createCmr(
    captureInput({
      moment,
      actor: { kind: 'field_user', label: DRIVER, deviceId: `dev-${suffix}`, locale: 'en' },
      pages: [page(seed)],
      meta: { qualityOverrides: [], attestation: testAttestation(moment), mockScenario: scenario },
    }),
    { db, notify },
  );
  cmrIds.push(res.record.id);
  return res;
}

async function extractedRecord(scenario: string, seed: number, moment: 'DELIVERY_POD' | 'PICKUP' = 'DELIVERY_POD') {
  const res = await capture(scenario, seed, moment);
  expect((await runExtraction(res.record.id, { client })).outcome).toBe('done');
  return res.record;
}

type Body = { id: string; type: string; occurredAt: string; data: Record<string, unknown> };

async function rows(cmrId: string, subscriptionId = activeSub) {
  const list = await db.webhookDelivery.findMany({ where: { cmrId, subscriptionId }, orderBy: { createdAt: 'asc' } });
  return list.map((r) => ({ event: r.event, body: JSON.parse(r.body ?? '{}') as Body, text: r.body ?? '' }));
}
const eventsOf = async (cmrId: string) => (await rows(cmrId)).map((r) => r.event);
const countOf = async (cmrId: string, event: string) => (await eventsOf(cmrId)).filter((e) => e === event).length;

beforeAll(async () => {
  await getBoss();
  for (const { dsvOrderId, ...rest } of seedOrders(new Date())) {
    await db.order.upsert({ where: { dsvOrderId }, create: { dsvOrderId, ...rest }, update: rest });
  }
  // The table accepts the reserved names too; they just never fire.
  const events = [...FIRING_EVENT_TYPES, 'cmr.issued', 'cmr.delivered'];
  activeSub = (
    await db.webhookSubscription.create({
      data: { url: 'https://hooks.example.test/events', events, secret: 'test-secret-1234567890' },
      select: { id: true },
    })
  ).id;
  inactiveSub = (
    await db.webhookSubscription.create({
      data: { url: 'https://hooks.example.test/off', events, secret: 'test-secret-1234567890', active: false },
      select: { id: true },
    })
  ).id;
});

afterAll(async () => {
  await db.webhookDelivery.deleteMany({ where: { subscriptionId: { in: [activeSub, inactiveSub] } } });
  await db.webhookSubscription.deleteMany({ where: { id: { in: [activeSub, inactiveSub] } } });
  if (orderIds.length > 0) {
    await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "orderId" = NULL WHERE "orderId" = ANY($1)`, orderIds);
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
  }
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('cmr.captured (createCmr)', () => {
  it('writes one delivery per active subscription in the creating transaction, none for a replay', async () => {
    notify.mockClear();
    const input = captureInput({
      actor: { kind: 'field_user', label: DRIVER, deviceId: `dev-${suffix}`, locale: 'en' },
      pages: [page(901), page(902)],
      meta: { qualityOverrides: [], attestation: testAttestation(), mockScenario: 'pod-clean-100002' },
    });
    const first = await createCmr(input, { db, notify });
    cmrIds.push(first.record.id);
    expect(first.created).toBe(true);
    expect(first.deliveryIds).toHaveLength(1);
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(first.deliveryIds));

    const list = await rows(first.record.id);
    expect(list.map((r) => r.event)).toEqual(['cmr.captured']);
    const { body } = list[0]!;
    expect(body.type).toBe('cmr.captured');
    expect(Object.keys(body).sort()).toEqual(['data', 'id', 'occurredAt', 'type']);
    expect(Object.keys(body.data).sort()).toEqual([...BASE_KEYS, 'pageCount'].sort());
    expect(body.data).toMatchObject({
      cmrId: first.record.id,
      publicId: first.record.publicId,
      reviewStatus: 'PROCESSING',
      stage: 'CAPTURED',
      origin: 'PAPER',
      captureMoment: 'DELIVERY_POD',
      orderId: null,
      dsvOrderId: null,
      podStatus: null,
      podComplete: false,
      flagCodes: [],
      headSeq: 1,
      pageCount: 2,
    });
    // inactive subscription: no row at all
    expect(await rows(first.record.id, inactiveSub)).toHaveLength(0);

    notify.mockClear();
    const again = await createCmr(input, { db, notify });
    expect(again).toMatchObject({ created: false, deliveryIds: [] });
    expect(await countOf(first.record.id, 'cmr.captured')).toBe(1);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('cmr.extracted, cmr.needs_review and cmr.flagged', () => {
  it('the first reading produces captured, extracted and needs_review, never flagged', async () => {
    const rec = await extractedRecord('pod-reservations-100008', 911);
    const list = await rows(rec.id);
    expect(list.map((r) => r.event).sort()).toEqual(['cmr.captured', 'cmr.extracted', 'cmr.needs_review']);
    const extracted = list.find((r) => r.event === 'cmr.extracted')!.body.data;
    expect(Object.keys(extracted).sort()).toEqual([...BASE_KEYS, 'flags', 'parseStatus'].sort());
    expect(extracted).toMatchObject({ parseStatus: 'ok', reviewStatus: 'NEEDS_REVIEW', podComplete: true });
    expect((extracted.flags as { code: string }[]).length).toBeGreaterThan(0);
    // extracted is written before needs_review in the same mutation
    expect(list.map((r) => r.event).indexOf('cmr.extracted')).toBeLessThan(list.map((r) => r.event).indexOf('cmr.needs_review'));
    expect(await countOf(rec.id, 'cmr.flagged')).toBe(0);
  });

  it('a failed extraction produces needs_review only (no extracted, no flagged)', async () => {
    const res = await capture('failure', 912);
    await failExtraction(res.record.id, 'test failure');
    expect((await eventsOf(res.record.id)).sort()).toEqual(['cmr.captured', 'cmr.needs_review']);
  });

  it('an edit that adds a warn or block code emits flagged with newFlags; removing flags does not', async () => {
    const rec = await extractedRecord('pod-clean-100002', 913);
    expect(await countOf(rec.id, 'cmr.flagged')).toBe(0);

    await editFields(
      rec.id,
      CLERK,
      [
        { path: 'consigneeReceipt.present', value: false },
        { path: 'consigneeReceipt.stampPresent', value: false },
      ],
      db,
    );
    const flagged = (await rows(rec.id)).filter((r) => r.event === 'cmr.flagged');
    expect(flagged).toHaveLength(1);
    const data = flagged[0]!.body.data;
    expect(Object.keys(data).sort()).toEqual([...BASE_KEYS, 'flags', 'newFlags'].sort());
    expect(data.newFlags).toEqual(expect.arrayContaining([{ code: 'POD_INCOMPLETE', severity: 'block' }]));
    expect(data.flagCodes as string[]).toContain('POD_INCOMPLETE');
    expect(data.podComplete).toBe(false);

    // restoring box 24 removes the flag: no further flagged event
    await editFields(
      rec.id,
      CLERK,
      [
        { path: 'consigneeReceipt.present', value: true },
        { path: 'consigneeReceipt.stampPresent', value: true },
      ],
      db,
    );
    expect(await countOf(rec.id, 'cmr.flagged')).toBe(1);
  });

  it('an edit that reopens an approval emits needs_review and no flagged', async () => {
    const rec = await extractedRecord('pod-reservations-100008', 914);
    await approveRecord(rec.id, CLERK, undefined, db);
    const needsReview = await countOf(rec.id, 'cmr.needs_review');

    await editFields(rec.id, CLERK, [{ path: 'goods.packagesTotal', value: 10 }], db);
    expect(await countOf(rec.id, 'cmr.needs_review')).toBe(needsReview + 1);
    expect(await countOf(rec.id, 'cmr.flagged')).toBe(0);

    // a reopening edit that also adds a blocking flag still sends only needs_review
    await approveRecord(rec.id, CLERK, undefined, db);
    await editFields(rec.id, CLERK, [{ path: 'consigneeReceipt.present', value: false }], db);
    expect((await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } })).reviewStatus).toBe('NEEDS_REVIEW');
    expect(await countOf(rec.id, 'cmr.flagged')).toBe(0);
  });

  it('linking an order emits flagged only when it adds a warn or block code', async () => {
    const rec = await extractedRecord('pod-noref-suggested', 915);
    const order = await ownOrder();
    await linkOrder(rec.id, CLERK, order.id, db);
    // ORDER_SUGGESTED disappears; any DATA_MISMATCH against the cloned order would be new and warn
    const row = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
    const flagged = await countOf(rec.id, 'cmr.flagged');
    expect(flagged).toBe(row.flagCodes.includes('DATA_MISMATCH') ? 1 : 0);
  });
});

describe('cmr.approved and cmr.rejected', () => {
  it('approving a delivery proof linked to an order gives podStatus APPROVED, with the order id', async () => {
    const rec = await extractedRecord('pod-clean-100002', 921);
    const order = await ownOrder();
    await linkOrder(rec.id, CLERK, order.id, db);
    await approveRecord(rec.id, CLERK, undefined, db);
    const approved = (await rows(rec.id)).filter((r) => r.event === 'cmr.approved');
    expect(approved).toHaveLength(1);
    expect(approved[0]!.body.data).toMatchObject({
      reviewStatus: 'APPROVED',
      orderId: order.id,
      dsvOrderId: order.dsvOrderId,
      origin: 'PAPER',
      captureMoment: 'DELIVERY_POD',
      podStatus: 'APPROVED',
      podComplete: true,
    });
    expect(Object.keys(approved[0]!.body.data).sort()).toEqual(expect.arrayContaining(BASE_KEYS));
  });

  it('approving a pickup leaves the order podStatus unchanged', async () => {
    const rec = await extractedRecord('pickup-loading-res-100005', 922, 'PICKUP');
    const order = await ownOrder();
    await linkOrder(rec.id, CLERK, order.id, db);
    const before = (await db.order.findUniqueOrThrow({ where: { id: order.id } })).podStatus;
    await approveRecord(rec.id, CLERK, undefined, db);
    const approved = (await rows(rec.id)).find((r) => r.event === 'cmr.approved')!;
    expect(approved.body.data).toMatchObject({ captureMoment: 'PICKUP', podStatus: before, reviewStatus: 'APPROVED' });
    expect(approved.body.data.podStatus).toBe('NONE');
  });

  it('rejecting emits cmr.rejected for the active subscription only', async () => {
    const rec = await extractedRecord('pod-reservations-100008', 923);
    await rejectRecord(rec.id, CLERK, 'Wrong consignee, check again', db);
    const rejected = (await rows(rec.id)).filter((r) => r.event === 'cmr.rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.body.data).toMatchObject({ reviewStatus: 'REJECTED', podStatus: 'NONE' });
    expect(rejected[0]!.body.data.dsvOrderId).toEqual(expect.any(String));
    expect(await rows(rec.id, inactiveSub)).toHaveLength(0);
  });
});

describe('payload privacy and reserved events', () => {
  it('every body has the envelope and the 13 base keys, and no personal data or token', async () => {
    expect(cmrIds.length).toBeGreaterThan(5);
    let checked = 0;
    for (const id of cmrIds) {
      const rec = await db.cmrRecord.findUniqueOrThrow({ where: { id }, select: { statusToken: true, captureLinkToken: true } });
      for (const r of await rows(id)) {
        checked += 1;
        expect(Object.keys(r.body).sort()).toEqual(['data', 'id', 'occurredAt', 'type']);
        expect(r.body.type).toBe(r.event);
        expect(Object.keys(r.body.data)).toEqual(expect.arrayContaining(BASE_KEYS));
        for (const key of FORBIDDEN_KEYS) expect(r.body.data, `${r.event} has ${key}`).not.toHaveProperty(key);
        expect(r.text).not.toContain(DRIVER);
        expect(r.text).not.toContain('Zelda');
        expect(r.text).not.toContain(rec.statusToken);
        if (rec.captureLinkToken) expect(r.text).not.toContain(rec.captureLinkToken);
        expect(r.text).not.toContain(`dev-${suffix}`);
        expect(r.text).not.toContain('attestation');
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('cmr.issued and cmr.delivered subscriptions are stored but never receive a row', async () => {
    const sub = await db.webhookSubscription.findUniqueOrThrow({ where: { id: activeSub } });
    expect(sub.events).toEqual(expect.arrayContaining(['cmr.issued', 'cmr.delivered']));
    const reserved = await db.webhookDelivery.count({
      where: { subscriptionId: activeSub, event: { in: ['cmr.issued', 'cmr.delivered'] } },
    });
    expect(reserved).toBe(0);
    // and the six firing events were all seen by this subscription
    const seen = new Set((await db.webhookDelivery.findMany({ where: { subscriptionId: activeSub }, select: { event: true } })).map((r) => r.event));
    for (const e of FIRING_EVENT_TYPES) expect(seen.has(e), e).toBe(true);
  });
});
