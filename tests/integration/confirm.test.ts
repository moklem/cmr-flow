import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { POST as CONFIRM } from '@/app/api/internal/captures/[statusToken]/confirm/route';
import { GET as STATUS } from '@/app/api/internal/captures/[statusToken]/route';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { confirmCapture, type ConfirmInput } from '@/lib/cmr/confirm';
import { confirmPaths } from '@/lib/cmr/confirm-fields';
import { getField } from '@/lib/cmr/fields';
import { cmrFieldsSchema } from '@/lib/cmr/schema';
import { createCmr } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import { MockExtractionClient } from '@/lib/extraction/mock';
import { runExtraction } from '@/lib/extraction/pipeline';
import { getBoss } from '@/lib/jobs/boss';
import { seedOrders } from '@/prisma/seed-data/orders';
import { captureInput, page, TEST_URL } from './helpers';

process.env.DATABASE_URL = TEST_URL;
process.env.MOCK_LATENCY_MS = '0';
process.env.EXTRACTION_MODE = 'mock';
process.env.AUTO_APPROVE = 'true';
process.env.AUTO_APPROVE_THRESHOLD = '0.9';
process.env.CONFIRM_THRESHOLD = '0.85';

const db = createPrismaClient(TEST_URL, 10);
const client = new MockExtractionClient();
let seed = 4000;

const ACTOR = { name: 'Confirm Driver', deviceId: 'confirm-dev-1', locale: 'en' as const };
const input = (over: Partial<ConfirmInput> = {}): ConfirmInput => ({
  edits: [],
  podAssertion: null,
  box24Acknowledged: true,
  actor: ACTOR,
  ...over,
});

/** A fresh, extracted record. Earlier records are marked REJECTED so they cannot be duplicates. */
async function run(scenario: string, moment: 'DELIVERY_POD' | 'PICKUP' = 'DELIVERY_POD') {
  await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "reviewStatus" = 'REJECTED'`);
  const { record } = await createCmr(
    captureInput({ moment, pages: [page(seed++)], meta: { qualityOverrides: [], mockScenario: scenario } }),
    { db },
  );
  expect((await runExtraction(record.id, { client })).outcome).toBe('done');
  const row = await db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } });
  return { id: record.id, statusToken: row.statusToken, row };
}

const load = (id: string) => db.cmrRecord.findUniqueOrThrow({ where: { id } });
const versionOf = async (id: string, no: number) => {
  const v = await db.cmrVersion.findUniqueOrThrow({ where: { cmrId_versionNo: { cmrId: id, versionNo: no } } });
  return { ...v, fields: cmrFieldsSchema.parse(v.data) };
};
const eventsOf = (id: string) => db.auditEvent.findMany({ where: { cmrId: id }, orderBy: { seq: 'asc' } });

async function expectApiError(p: Promise<unknown>, status: number, code: string) {
  await expect(p).rejects.toMatchObject({ status, code });
}

beforeAll(async () => {
  await getBoss();
  for (const { dsvOrderId, ...rest } of seedOrders(new Date())) {
    await db.order.upsert({ where: { dsvOrderId }, create: { dsvOrderId, ...rest }, update: rest });
  }
});

afterAll(async () => {
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('confirmCapture (FR-B-17, FR-B-19)', () => {
  it('writes version 2 (user_confirmed) with edited leaves as user/1.0, the assertions and a field-user event', async () => {
    const r = await run('generic');
    expect(r.row.currentVersion).toBe(1);
    const before = await versionOf(r.id, 1);

    await confirmCapture(
      r.statusToken,
      input({ edits: [{ path: 'consignee.name', value: 'Seehof Gastro Test GmbH & Co' }], box24Acknowledged: true }),
      db,
    );

    const after = await load(r.id);
    expect(after.currentVersion).toBe(2);
    const v2 = await versionOf(r.id, 2);
    expect(v2.reason).toBe('user_confirmed');
    expect(v2.actorKind).toBe('field_user');
    expect(v2.fields.consignee.name).toEqual({ value: 'Seehof Gastro Test GmbH & Co', confidence: 1, source: 'user' });
    expect(v2.fields.assertions).toEqual({ podAssertion: null, box24Acknowledged: true });
    // Unedited leaves keep their stored confidence and source.
    expect(v2.fields.delivery.place.city.confidence).toBe(before.fields.delivery.place.city.confidence);
    expect(v2.fields.delivery.place.city.source).toBe(before.fields.delivery.place.city.source);
    // Version 1 is untouched.
    expect((await versionOf(r.id, 1)).dataHash).toBe(before.dataHash);

    const events = await eventsOf(r.id);
    const confirmed = events.find((e) => e.type === 'confirmed');
    expect(confirmed).toBeDefined();
    expect(confirmed!.payload).toMatchObject({
      paths: ['consignee.name'],
      podAssertion: null,
      box24Acknowledged: true,
      version: { versionNo: 2 },
    });
    expect((await verifyRecord(r.id, db)).valid).toBe(true);
  });

  it('a delivery capture without acknowledgement and without assertion is 422 BOX24_ACK_REQUIRED', async () => {
    const r = await run('generic');
    await expectApiError(
      confirmCapture(r.statusToken, input({ box24Acknowledged: false, podAssertion: null }), db),
      422,
      'BOX24_ACK_REQUIRED',
    );
    expect((await load(r.id)).currentVersion).toBe(1);
  });

  it('a pickup capture needs no box-24 acknowledgement and stores none', async () => {
    const r = await run('generic', 'PICKUP');
    await confirmCapture(r.statusToken, input({ box24Acknowledged: false, podAssertion: null }), db);
    const v2 = await versionOf(r.id, 2);
    expect(v2.fields.assertions).toEqual({ podAssertion: null, box24Acknowledged: false });
  });

  it("pod-unsigned-100004 + 'present' (It is there) -> POD_SIGNATURE_DISPUTED, not POD_INCOMPLETE, never approved", async () => {
    const r = await run('pod-unsigned-100004');
    expect(r.row.flagCodes).toContain('POD_INCOMPLETE');
    await confirmCapture(r.statusToken, input({ podAssertion: 'present', box24Acknowledged: true }), db);
    const after = await load(r.id);
    expect(after.flagCodes).toContain('POD_SIGNATURE_DISPUTED');
    expect(after.flagCodes).not.toContain('POD_INCOMPLETE');
    expect(after.reviewStatus).toBe('NEEDS_REVIEW');
    expect(after.reviewStatus).not.toBe('APPROVED');
    expect((await versionOf(r.id, 2)).fields.assertions).toEqual({ podAssertion: 'present', box24Acknowledged: true });
    expect((await verifyRecord(r.id, db)).valid).toBe(true);
  });

  it("pod-unsigned-100004 + 'not_signed' -> POD_INCOMPLETE, NEEDS_REVIEW", async () => {
    const r = await run('pod-unsigned-100004');
    await confirmCapture(r.statusToken, input({ podAssertion: 'not_signed', box24Acknowledged: false }), db);
    const after = await load(r.id);
    expect(after.flagCodes).toContain('POD_INCOMPLETE');
    expect(after.flagCodes).not.toContain('POD_SIGNATURE_DISPUTED');
    expect(after.reviewStatus).toBe('NEEDS_REVIEW');
  });

  it('a box-24 signature typed on the phone is a claim: POD_SIGNATURE_DISPUTED, never approved', async () => {
    const r = await run('pod-unsigned-100004');
    await confirmCapture(
      r.statusToken,
      input({ edits: [{ path: 'consigneeReceipt.present', value: true }], box24Acknowledged: true }),
      db,
    );
    const after = await load(r.id);
    expect(after.flagCodes).toContain('POD_SIGNATURE_DISPUTED');
    expect(after.reviewStatus).toBe('NEEDS_REVIEW');
  });

  it("'not_signed' on a record whose signature was detected still sends it to review", async () => {
    const r = await run('pod-clean-100002');
    expect(r.row.reviewStatus).toBe('APPROVED');
    await confirmCapture(r.statusToken, input({ podAssertion: 'not_signed', box24Acknowledged: false }), db);
    const after = await load(r.id);
    expect(after.flagCodes).toContain('POD_INCOMPLETE');
    expect(after.reviewStatus).toBe('NEEDS_REVIEW');
    const events = await eventsOf(r.id);
    expect(events.some((e) => e.type === 'flag_added')).toBe(true);
    expect((await verifyRecord(r.id, db)).valid).toBe(true);
  });

  it('pod-clean-100002 (system-approved) + confirm without edits stays APPROVED', async () => {
    const r = await run('pod-clean-100002');
    expect(r.row.reviewStatus).toBe('APPROVED');
    await confirmCapture(r.statusToken, input(), db);
    const after = await load(r.id);
    expect(after.reviewStatus).toBe('APPROVED');
    expect(after.decidedBy).toBe('system');
    expect(after.flagCodes).toEqual([]);
    expect((await verifyRecord(r.id, db)).valid).toBe(true);
  });

  it('pod-clean-100002 + an edit to a non-matching consignee -> NEEDS_REVIEW with DATA_MISMATCH and an audit event', async () => {
    const r = await run('pod-clean-100002');
    expect(r.row.reviewStatus).toBe('APPROVED');
    await confirmCapture(
      r.statusToken,
      input({ edits: [{ path: 'consignee.name', value: 'Completely Different Trading Ltd' }] }),
      db,
    );
    const after = await load(r.id);
    expect(after.reviewStatus).toBe('NEEDS_REVIEW');
    expect(after.flagCodes).toContain('DATA_MISMATCH');
    const reverted = (await eventsOf(r.id)).find((e) => e.type === 'flag_added');
    expect(reverted?.payload).toMatchObject({ reason: 'system_approval_reverted', trigger: 'user_confirmed' });
    expect((await verifyRecord(r.id, db)).valid).toBe(true);
  });

  it('confirming key fields unchanged lifts LOW_CONFIDENCE for them (user-confirmed counts)', async () => {
    const r = await run('generic');
    expect(r.row.flagCodes).toContain('LOW_CONFIDENCE');
    const before = await versionOf(r.id, 1);
    await confirmCapture(r.statusToken, input(), db);
    const after = await load(r.id);
    expect(after.flagCodes).not.toContain('LOW_CONFIDENCE');
    // The stored confidences are not rewritten.
    const v2 = await versionOf(r.id, 2);
    expect(getField(v2.fields, 'consignee.name')?.confidence).toBe(getField(before.fields, 'consignee.name')?.confidence);
    // No order reference on the generic scenario: it can not be auto-approved.
    expect(after.reviewStatus).toBe('NEEDS_REVIEW');
  });

  it('a second confirm is 409 ALREADY_CONFIRMED and writes nothing', async () => {
    const r = await run('generic');
    await confirmCapture(r.statusToken, input(), db);
    const count = (await eventsOf(r.id)).length;
    await expectApiError(confirmCapture(r.statusToken, input(), db), 409, 'ALREADY_CONFIRMED');
    expect((await eventsOf(r.id)).length).toBe(count);
    expect((await load(r.id)).currentVersion).toBe(2);
  });

  it('two concurrent confirms: exactly one wins', async () => {
    const r = await run('generic');
    const results = await Promise.allSettled([
      confirmCapture(r.statusToken, input(), db),
      confirmCapture(r.statusToken, input(), db),
    ]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect((await load(r.id)).currentVersion).toBe(2);
    expect((await verifyRecord(r.id, db)).valid).toBe(true);
  });

  it('a record that is still being read is 409 NOT_READY; an unknown token is 404', async () => {
    await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "reviewStatus" = 'REJECTED'`);
    const { record } = await createCmr(captureInput({ pages: [page(seed++)] }), { db });
    const row = await load(record.id);
    await expectApiError(confirmCapture(row.statusToken, input(), db), 409, 'NOT_READY');
    await expectApiError(confirmCapture('does-not-exist', input(), db), 404, 'NOT_FOUND');
  });

  it('edits are limited to the key fields', async () => {
    const r = await run('generic');
    await expectApiError(
      confirmCapture(r.statusToken, input({ edits: [{ path: 'sender.name', value: 'x' }] }), db),
      422,
      'INVALID_EDIT',
    );
    await expectApiError(
      confirmCapture(r.statusToken, input({ edits: [{ path: 'goods.packagesTotal', value: 'many' }] }), db),
      422,
      'INVALID_EDIT',
    );
    expect((await load(r.id)).currentVersion).toBe(1);
  });

  it('a rejected record cannot be confirmed from the phone', async () => {
    const r = await run('generic');
    await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "reviewStatus" = 'REJECTED' WHERE id = '${r.id}'`);
    await expectApiError(confirmCapture(r.statusToken, input(), db), 409, 'NOT_CONFIRMABLE');
  });

  it('box 24 fields are not on the confirm list for a pickup', () => {
    expect(confirmPaths('PICKUP')).not.toContain('consigneeReceipt.present');
    expect(confirmPaths('DELIVERY_POD')).toContain('consigneeReceipt.present');
  });
});

describe('POST /confirm route', () => {
  const post = (statusToken: string, body: unknown) =>
    CONFIRM(
      new Request(`http://localhost/api/internal/captures/${statusToken}/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ statusToken }) },
    );

  it('returns the status document with confirmed: true; 422 and 400 use the standard error shape', async () => {
    const r = await run('generic');
    const bad = await post(r.statusToken, { ...input(), box24Acknowledged: false });
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('BOX24_ACK_REQUIRED');

    const invalid = await post(r.statusToken, { edits: 'nope' });
    expect(invalid.status).toBe(400);

    const ok = await post(r.statusToken, input());
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    const body = (await ok.json()) as { confirmed: boolean; pipelineState: string; viewUrl: string | null };
    expect(body.confirmed).toBe(true);
    expect(body.pipelineState).toBe('DONE');
    expect(body.viewUrl).toMatch(/^\/v\//);

    const status = await STATUS(new Request('http://localhost/x'), { params: Promise.resolve({ statusToken: r.statusToken }) });
    expect(((await status.json()) as { confirmed: boolean }).confirmed).toBe(true);
  });
});
