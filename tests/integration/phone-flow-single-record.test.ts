import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { isAwaitingPhoneConfirmation, PHONE_CONFIRM_GRACE_MS } from '@/lib/cmr/awaiting';
import { confirmCapture } from '@/lib/cmr/confirm';
import { cmrFieldsSchema } from '@/lib/cmr/schema';
import { createCmr } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import { MockExtractionClient } from '@/lib/extraction/mock';
import { runExtraction } from '@/lib/extraction/pipeline';
import { getBoss } from '@/lib/jobs/boss';
import { parseInboxFilters, queryInbox } from '@/lib/office/inbox-query';
import { captureInput, page, TEST_URL } from './helpers';

process.env.DATABASE_URL = TEST_URL;
process.env.MOCK_LATENCY_MS = '0';
process.env.EXTRACTION_MODE = 'mock';
process.env.CONFIRM_THRESHOLD = '0.85';

const db = createPrismaClient(TEST_URL, 10);
const client = new MockExtractionClient();

beforeAll(async () => {
  await getBoss();
});

afterAll(async () => {
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

// Regression for the report "the CMR is sent to the back office at step 3 and again at step 4"
// (plan 01-12). The upload before the confirm screen is by design. It must stay ONE record: the
// confirmation is version 2 of the same record, and the office sees "awaiting phone confirmation"
// until then.
describe('phone flow: upload, reading, confirmation = one record (FR-B-09, FR-B-17)', () => {
  it('a retried upload and a replayed extraction do not duplicate; confirming adds version 2 to the same record', async () => {
    const recordsBefore = await db.cmrRecord.count();
    const input = captureInput({
      pages: [page(9100)],
      meta: { qualityOverrides: [], mockScenario: 'generic' },
    });

    // Step 3: Send CMR. The phone retries the same captureKey (lost response, offline queue).
    const first = await createCmr(input, { db });
    const retry = await createCmr(input, { db });
    expect(first.created).toBe(true);
    expect(retry.created).toBe(false);
    expect(retry.record.id).toBe(first.record.id);

    // The worker reads it; a second delivery of the same job is a no-op.
    expect((await runExtraction(first.record.id, { client })).outcome).toBe('done');
    expect((await runExtraction(first.record.id, { client })).outcome).toBe('skipped');

    // What the office sees BEFORE the phone confirmed: one record in the review queue, marked.
    const inboxBefore = await queryInbox(parseInboxFilters({ q: first.record.publicId }), db);
    expect(inboxBefore.rows).toHaveLength(1);
    expect(inboxBefore.rows[0]).toMatchObject({ id: first.record.id, reviewStatus: 'NEEDS_REVIEW', awaitingPhone: true });
    expect(await db.cmrRecord.count()).toBe(recordsBefore + 1);
    expect(await db.cmrVersion.count({ where: { cmrId: first.record.id } })).toBe(1);

    // Step 4: Confirm and send. High-confidence fields are editable too (FR-B-17).
    const row = await db.cmrRecord.findUniqueOrThrow({ where: { id: first.record.id } });
    const before = cmrFieldsSchema.parse(
      (await db.cmrVersion.findUniqueOrThrow({ where: { cmrId_versionNo: { cmrId: row.id, versionNo: 1 } } })).data,
    );
    expect(before.delivery.place.countryIso2.confidence).toBeGreaterThanOrEqual(0.85); // not an amber field
    const res = await confirmCapture(
      row.statusToken,
      {
        edits: [{ path: 'delivery.place.countryIso2', value: 'AT' }],
        podAssertion: null,
        box24Acknowledged: true,
        actor: { name: 'Confirm Driver', deviceId: 'single-record-dev', locale: 'en' },
      },
      db,
    );
    expect(res).toEqual({ cmrId: row.id, versionNo: 2 });

    // Still ONE record, two versions of it, one captured and one confirmed event.
    expect(await db.cmrRecord.count()).toBe(recordsBefore + 1);
    expect(await db.cmrRecord.count({ where: { captureKey: input.captureKey } })).toBe(1);
    const versions = await db.cmrVersion.findMany({ where: { cmrId: row.id }, orderBy: { versionNo: 'asc' } });
    expect(versions.map((v) => v.reason)).toEqual(['extracted', 'user_confirmed']);
    const events = await db.auditEvent.findMany({ where: { cmrId: row.id }, orderBy: { seq: 'asc' } });
    const count = (type: string) => events.filter((e) => e.type === type).length;
    expect(count('captured')).toBe(1);
    expect(count('extracted')).toBe(1);
    expect(count('confirmed')).toBe(1);

    // The edited high-confidence field is user/1.0; everything else keeps what the model said.
    const after = cmrFieldsSchema.parse(versions[1]!.data);
    expect(after.delivery.place.countryIso2).toEqual({ value: 'AT', confidence: 1, source: 'user' });
    expect(after.consignee.name).toEqual(before.consignee.name);
    expect(after.delivery.place.city).toEqual(before.delivery.place.city);
    expect((await verifyRecord(row.id, db)).valid).toBe(true);

    // After the confirmation the marker is gone.
    const inboxAfter = await queryInbox(parseInboxFilters({ status: 'ALL', q: first.record.publicId }), db);
    expect(inboxAfter.rows).toHaveLength(1);
    expect(inboxAfter.rows[0]!.awaitingPhone).toBe(false);
  });

  it('the marker ends on its own after the grace period when the person never confirms', async () => {
    const { record } = await createCmr(
      captureInput({ pages: [page(9101)], meta: { qualityOverrides: [], mockScenario: 'generic' } }),
      { db },
    );
    await runExtraction(record.id, { client });
    const row = await db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } });
    const input = { ...row, confirmed: false };
    expect(isAwaitingPhoneConfirmation(input, new Date(row.createdAt.getTime() + 60_000))).toBe(true);
    expect(isAwaitingPhoneConfirmation(input, new Date(row.createdAt.getTime() + PHONE_CONFIRM_GRACE_MS + 1))).toBe(false);
  });
});
