import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decideInTx } from '@/lib/cmr/decide';
import { cmrFieldsSchema } from '@/lib/cmr/schema';
import { createCmr, mutate } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import { MockExtractionClient } from '@/lib/extraction/mock';
import { runExtraction } from '@/lib/extraction/pipeline';
import { getBoss } from '@/lib/jobs/boss';
import { seedOrders } from '@/prisma/seed-data/orders';
import { captureInput, page, testAttestation, TEST_URL } from './helpers';

// WR-07: the candidate lookup for an exact printed reference must normalise like matchOrder
// (upper case letters and digits only), also for an order outside the +-10 day window.

process.env.DATABASE_URL = TEST_URL;
process.env.MOCK_LATENCY_MS = '0';
process.env.EXTRACTION_MODE = 'mock';
process.env.CONFIRM_THRESHOLD = '0.85';
// These tests exercise the clerk flow: automatic approval is switched off here (SPEC 24.15 is in auto-approve.test.ts).
process.env.AUTO_APPROVE_MIN_MATCH = '2';
const db = createPrismaClient(TEST_URL, 8);
const client = new MockExtractionClient();
const CLERK = { kind: 'office_user' as const, label: 'exactrefclerk' };

const LONG_AGO = new Date('2020-01-01T08:00:00.000Z');
const COMPACT_ORDER = 'DSVRD2026990001'; // stored without separators
const HYPHEN_ORDER = 'DSV-RD-2026-990002'; // stored with separators

let seedNo = 900;

async function farOrder(dsvOrderId: string) {
  const { dsvOrderId: _ignored, ...rest } = seedOrders(new Date())[0]!;
  void _ignored;
  return db.order.upsert({
    where: { dsvOrderId },
    create: { dsvOrderId, ...rest, plannedPickupDate: LONG_AGO },
    update: { plannedPickupDate: LONG_AGO },
  });
}

/** A record without a printed reference, then an office edit that sets it and re-runs the decision. */
async function printRef(printed: string) {
  const { record } = await createCmr(
    captureInput({
      pages: [page(seedNo++)],
      meta: { qualityOverrides: [], attestation: testAttestation(), mockScenario: 'pod-noref-unmatched' },
    }),
    { db },
  );
  expect((await runExtraction(record.id, { client })).outcome).toBe('done');
  await mutate(
    record.id,
    CLERK,
    async (ctx) => {
      const data = cmrFieldsSchema.parse(ctx.current!.data);
      data.otherIndications.dsvOrderRef = { value: printed, confidence: 1, source: 'office' };
      const d = await decideInTx(ctx, { data, parseStatus: 'ok', reason: 'office_edit' });
      return {
        version: { data: d.data, reason: 'office_edit' },
        events: [{ type: 'office_edit', payload: { test: true } }, ...d.events],
        projection: d.projection,
        webhooks: d.webhooks,
      };
    },
    { db },
  );
  return db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } });
}

let compactOrderId = '';
let hyphenOrderId = '';

beforeAll(async () => {
  await getBoss();
  for (const { dsvOrderId, ...rest } of seedOrders(new Date())) {
    await db.order.upsert({ where: { dsvOrderId }, create: { dsvOrderId, ...rest }, update: rest });
  }
  compactOrderId = (await farOrder(COMPACT_ORDER)).id;
  hyphenOrderId = (await farOrder(HYPHEN_ORDER)).id;
});

afterAll(async () => {
  // seed.test counts the orders of the shared database: leave only the seeded ones. The records that
  // point at the extra orders are plain mutable projections, so they can be unlinked first.
  const ids = [compactOrderId, hyphenOrderId].filter(Boolean);
  await db.cmrRecord.updateMany({ where: { orderId: { in: ids } }, data: { orderId: null } });
  await db.order.deleteMany({ where: { id: { in: ids } } });
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('exact order reference lookup uses the matcher normalisation (WR-07)', () => {
  it('finds an order stored without separators when the CMR prints them, outside the date window', async () => {
    const row = await printRef('DSV-RD-2026-990001');
    expect(row.matchStatus).toBe('MATCHED');
    expect(row.orderId).toBe(compactOrderId);
  });

  it('finds an order stored with separators when the CMR prints spaces and lower case', async () => {
    const row = await printRef('dsv rd 2026 990002');
    expect(row.matchStatus).toBe('MATCHED');
    expect(row.orderId).toBe(hyphenOrderId);
  });

  it('still finds the same-format reference (no regression)', async () => {
    const row = await printRef('DSV-RD-2026-990002');
    expect(row.matchStatus).toBe('MATCHED');
    expect(row.orderId).toBe(hyphenOrderId);
  });

  it('a reference that matches no order stays unmatched', async () => {
    const row = await printRef('DSV-RD-2026-990999');
    expect(row.orderId).not.toBe(compactOrderId);
    expect(row.orderId).not.toBe(hyphenOrderId);
    expect(row.matchStatus).not.toBe('MATCHED');
  });
});
