import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { POST as EDIT } from '@/app/api/internal/office/cmrs/[id]/edit/route';
import { POST as LINK } from '@/app/api/internal/office/cmrs/[id]/order/route';
import { GET as SEARCH } from '@/app/api/internal/office/orders/route';
import { hashPassword } from '@/lib/auth/scrypt';
import { SESSION_COOKIE, signSession } from '@/lib/auth/session';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { getField } from '@/lib/cmr/fields';
import { editFields, linkOrder } from '@/lib/cmr/office-edit';
import { approveRecord } from '@/lib/cmr/review';
import { cmrFieldsSchema } from '@/lib/cmr/schema';
import { createCmr } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import { MockExtractionClient } from '@/lib/extraction/mock';
import { runExtraction } from '@/lib/extraction/pipeline';
import { getBoss } from '@/lib/jobs/boss';
import { seedOrders } from '@/prisma/seed-data/orders';
import { captureInput, page, TEST_URL } from './helpers';

process.env.DATABASE_URL = TEST_URL;
process.env.APP_BASE_URL = 'http://localhost:3000';
process.env.MOCK_LATENCY_MS = '0';
process.env.EXTRACTION_MODE = 'mock';
process.env.AUTO_APPROVE = 'true';
process.env.AUTO_APPROVE_THRESHOLD = '0.9';
process.env.CONFIRM_THRESHOLD = '0.85';
const ORIGIN = 'http://localhost:3000';

const db = createPrismaClient(TEST_URL, 10);
const client = new MockExtractionClient();
const suffix = randomBytes(4).toString('hex');
const CLERK = `editclerk_${suffix}`;
const clerk = { username: CLERK };
let cookie = '';

async function run(scenario: string, seed: number) {
  // Every test uses its own record of the same orders; earlier ones must not count as duplicates.
  await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "reviewStatus" = 'REJECTED'`);
  const { record } = await createCmr(
    captureInput({ pages: [page(seed)], meta: { qualityOverrides: [], mockScenario: scenario } }),
    { db },
  );
  expect((await runExtraction(record.id, { client })).outcome).toBe('done');
  return record;
}

const load = (id: string) => db.cmrRecord.findUniqueOrThrow({ where: { id } });
const eventsOf = (id: string) => db.auditEvent.findMany({ where: { cmrId: id }, orderBy: { seq: 'asc' } });
const versionsOf = (id: string) => db.cmrVersion.findMany({ where: { cmrId: id }, orderBy: { versionNo: 'asc' } });
const dataOf = async (id: string, versionNo: number) =>
  cmrFieldsSchema.parse((await db.cmrVersion.findFirstOrThrow({ where: { cmrId: id, versionNo } })).data);
async function expectValidChain(id: string) {
  expect((await verifyRecord(id, db)).valid).toBe(true);
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
function post(path: string, body: unknown, opts: { cookie?: string; origin?: string | null } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const origin = opts.origin === undefined ? ORIGIN : opts.origin;
  if (origin) headers.origin = origin;
  if (opts.cookie !== undefined) headers.cookie = opts.cookie;
  return new Request(`${ORIGIN}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
}
const edit = (id: string, body: unknown, o: Parameters<typeof post>[2] = { cookie }) =>
  EDIT(post(`/api/internal/office/cmrs/${id}/edit`, body, o), ctx(id));
const link = (id: string, body: unknown, o: Parameters<typeof post>[2] = { cookie }) =>
  LINK(post(`/api/internal/office/cmrs/${id}/order`, body, o), ctx(id));
const search = (q: string, withCookie = true) =>
  SEARCH(
    new Request(`${ORIGIN}/api/internal/office/orders?q=${encodeURIComponent(q)}`, {
      headers: withCookie ? { cookie } : {},
    }),
  );

beforeAll(async () => {
  await getBoss();
  for (const { dsvOrderId, ...rest } of seedOrders(new Date())) {
    await db.order.upsert({ where: { dsvOrderId }, create: { dsvOrderId, ...rest }, update: rest });
  }
  // Earlier records of other suites share these orders and moments: keep them from looking like
  // duplicates of the records below.
  await db.$executeRawUnsafe(`UPDATE "CmrRecord" SET "reviewStatus" = 'REJECTED'`);
  const user = await db.officeUser.create({
    data: { username: CLERK, passwordHash: await hashPassword('correct horse battery staple'), role: 'clerk' },
  });
  cookie = `${SESSION_COOKIE}=${await signSession({ sub: user.id, username: user.username, role: 'clerk' })}`;
});

afterAll(async () => {
  // seed.test counts office users, so leave none behind
  await db.officeUser.deleteMany({ where: { username: CLERK } });
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('editFields: a new version through the kernel and the decision step (FR-O-03)', () => {
  it('creates version 2 with reason office_edit, source office, confidence 1 and an office_edit event', async () => {
    const rec = await run('pod-reservations-100008', 201);
    const before = await load(rec.id);
    expect(before.currentVersion).toBe(1);

    const res = await editFields(rec.id, clerk, [{ path: 'consignee.name', value: 'Flandre Metaux Test SARL (Lille)' }], db);
    expect(res).toMatchObject({ changed: true, versionNo: 2 });

    const versions = await versionsOf(rec.id);
    expect(versions.map((v) => [v.versionNo, v.reason])).toEqual([
      [1, 'extracted'],
      [2, 'office_edit'],
    ]);
    expect(versions[1]!.actorKind).toBe('office_user');
    const v2 = await dataOf(rec.id, 2);
    expect(v2.consignee.name).toEqual({ value: 'Flandre Metaux Test SARL (Lille)', confidence: 1, source: 'office' });
    // version 1 is untouched
    expect((await dataOf(rec.id, 1)).consignee.name.value).toBe('Flandre Metaux Test SARL');

    const evs = await eventsOf(rec.id);
    const e = evs.find((x) => x.type === 'office_edit')!;
    expect(e.actor).toMatchObject({ kind: 'office_user' });
    expect(e.payload).toMatchObject({
      paths: ['consignee.name'],
      version: { versionNo: 2, dataHash: versions[1]!.dataHash },
    });
    expect((await load(rec.id)).consigneeName).toBe('Flandre Metaux Test SARL (Lille)');
    await expectValidChain(rec.id);
  });

  it('fixing the packages mismatch removes DATA_MISMATCH but keeps RESERVATIONS_DELIVERY (flags are re-derived)', async () => {
    const rec = await run('pod-reservations-100008', 202);
    expect((await load(rec.id)).flagCodes.sort()).toEqual(['DATA_MISMATCH', 'RESERVATIONS_DELIVERY']);

    await editFields(rec.id, clerk, [{ path: 'goods.packagesTotal', value: 10 }], db);
    const row = await load(rec.id);
    expect(row.flagCodes).toEqual(['RESERVATIONS_DELIVERY']);
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
    const v2 = await dataOf(rec.id, 2);
    expect(getField(v2, 'goods.packagesTotal')).toMatchObject({ value: 10, confidence: 1, source: 'office' });

    // a second, different edit does not accumulate flags either
    await editFields(rec.id, clerk, [{ path: 'consigneeReceipt.signerName', value: 'A. Test' }], db);
    expect((await load(rec.id)).flagCodes).toEqual(['RESERVATIONS_DELIVERY']);
    await expectValidChain(rec.id);
  });

  it('an edit never approves on its own: approval stays an explicit clerk action (T-01-55)', async () => {
    const rec = await run('pod-reservations-100008', 203);
    // After these edits nothing is left that would stop the strict auto-approval rule.
    await editFields(
      rec.id,
      clerk,
      [
        { path: 'goods.packagesTotal', value: 10 },
        { path: 'consigneeReceipt.reservationsPresent', value: false },
      ],
      db,
    );
    const row = await load(rec.id);
    expect(row.flagCodes).toEqual([]);
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(row.decidedBy).toBeNull();
    const evs = await eventsOf(rec.id);
    expect(evs.filter((e) => e.type === 'approved')).toHaveLength(0);
    expect(await db.webhookDelivery.count({ where: { cmrId: rec.id, event: 'cmr.approved' } })).toBe(0);

    await approveRecord(rec.id, clerk, undefined, db);
    expect(await load(rec.id)).toMatchObject({ reviewStatus: 'APPROVED', decidedBy: 'office' });
    await expectValidChain(rec.id);
  });

  it('an edit on an office-approved record keeps it APPROVED (sticky) and still refreshes the flags', async () => {
    const rec = await run('pod-reservations-100008', 204);
    await approveRecord(rec.id, clerk, undefined, db);
    const approved = await load(rec.id);

    await editFields(rec.id, clerk, [{ path: 'goods.packagesTotal', value: 10 }], db);
    const after = await load(rec.id);
    expect(after.reviewStatus).toBe('APPROVED');
    expect(after.decidedBy).toBe('office');
    expect(after.decidedAt?.getTime()).toBe(approved.decidedAt?.getTime());
    expect(after.flagCodes).toEqual(['RESERVATIONS_DELIVERY']);
    expect((await eventsOf(rec.id)).filter((e) => e.type === 'approved')).toHaveLength(1);
    await expectValidChain(rec.id);
  });

  it('an edit that changes nothing writes no version and no event', async () => {
    const rec = await run('pod-reservations-100008', 205);
    await editFields(rec.id, clerk, [{ path: 'consignee.name', value: 'Same Name Test' }], db);
    const headBefore = (await load(rec.id)).headSeq;
    const res = await editFields(rec.id, clerk, [{ path: 'consignee.name', value: 'Same Name Test' }], db);
    expect(res).toMatchObject({ changed: false, versionNo: 2 });
    expect((await load(rec.id)).headSeq).toBe(headBefore);
    expect(await versionsOf(rec.id)).toHaveLength(2);
  });
});

describe('linkOrder: accept a suggestion or link by hand (matched event by the office)', () => {
  it('ORDER_SUGGESTED -> MATCHED, audited, not auto-approved; the link survives later edits', async () => {
    const rec = await run('pod-noref-suggested', 211);
    const row = await load(rec.id);
    expect(row.matchStatus).toBe('SUGGESTED');
    expect(row.flagCodes).toContain('ORDER_SUGGESTED');
    const order = await db.order.findUniqueOrThrow({ where: { dsvOrderId: 'DSV-RD-2026-100002' } });

    const res = await linkOrder(rec.id, clerk, order.id, db);
    expect(res).toMatchObject({ changed: true, orderId: order.id, dsvOrderId: 'DSV-RD-2026-100002' });
    const linked = await load(rec.id);
    expect(linked.matchStatus).toBe('MATCHED');
    expect(linked.orderId).toBe(order.id);
    expect(linked.flagCodes).not.toContain('ORDER_SUGGESTED');
    expect(linked.reviewStatus).toBe('NEEDS_REVIEW'); // exactRef is false, so never auto-approved
    expect(linked.decidedBy).toBeNull();

    const matched = (await eventsOf(rec.id)).filter((e) => e.type === 'matched').at(-1)!;
    expect(matched.actor).toMatchObject({ kind: 'office_user' });
    expect(matched.payload).toMatchObject({ by: 'office', orderId: order.id });

    // Linking the same order again is a no-op.
    const again = await linkOrder(rec.id, clerk, order.id, db);
    expect(again.changed).toBe(false);

    // A later edit re-runs matching; the hand-picked link must not be lost.
    await editFields(rec.id, clerk, [{ path: 'consignee.city', value: 'Poznan' }], db);
    const after = await load(rec.id);
    expect(after.matchStatus).toBe('MATCHED');
    expect(after.orderId).toBe(order.id);
    expect(after.flagCodes).not.toContain('ORDER_SUGGESTED');
    expect(after.flagCodes).not.toContain('ORDER_UNMATCHED');
    await expectValidChain(rec.id);
  });

  it('an unmatched record can be linked to any existing order, an unknown order id is a 404', async () => {
    const rec = await run('pod-noref-unmatched', 212);
    expect((await load(rec.id)).matchStatus).toBe('UNMATCHED');
    const order = await db.order.findUniqueOrThrow({ where: { dsvOrderId: 'DSV-RD-2026-100010' } });
    await linkOrder(rec.id, clerk, order.id, db);
    const row = await load(rec.id);
    expect(row).toMatchObject({ matchStatus: 'MATCHED', orderId: order.id });
    expect(row.flagCodes).not.toContain('ORDER_UNMATCHED');

    await expect(linkOrder(rec.id, clerk, 'no-such-order', db)).rejects.toMatchObject({
      status: 404,
      code: 'ORDER_NOT_FOUND',
    });
    await expectValidChain(rec.id);
  });
});

describe('routes: zod, registry checks, auth and CSRF', () => {
  it('rejects an unknown path, a non-editable path and a value of the wrong type with 422 INVALID_EDIT', async () => {
    const rec = await run('pod-reservations-100008', 221);
    for (const bad of [
      { path: 'no.such.field', value: 'x' },
      { path: 'goods[0].grossWeightText', value: '12 kg' }, // registered but not editable
      { path: 'goods[0].packages', value: 'many' }, // wrong type
      { path: 'goods[0].packages', value: 1.5 }, // not an integer
      { path: 'goods[7].packages', value: 3 }, // no such line
      { path: 'consigneeReceipt.date', value: '31.12.2026' }, // not an ISO date
      { path: '__proto__.polluted', value: 'x' },
    ]) {
      const res = await edit(rec.id, { edits: [bad] });
      expect(res.status, bad.path).toBe(422);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('INVALID_EDIT');
    }
    expect((await load(rec.id)).currentVersion).toBe(1);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('validates the body shape (400) and requires a session (401) and the Origin header (403)', async () => {
    const rec = await run('pod-reservations-100008', 222);
    expect((await edit(rec.id, { edits: [] })).status).toBe(400);
    expect((await edit(rec.id, { edits: [{ path: 'consignee.name' }] })).status).toBe(400);
    expect((await edit(rec.id, { edits: [{ path: 'consignee.name', value: { a: 1 } }] })).status).toBe(400);
    expect((await edit(rec.id, { edits: [{ path: 'consignee.name', value: 'x' }] }, {})).status).toBe(401);
    expect(
      (await edit(rec.id, { edits: [{ path: 'consignee.name', value: 'x' }] }, { cookie, origin: 'http://evil.example' })).status,
    ).toBe(403);
    expect((await link(rec.id, { orderId: 'x' }, {})).status).toBe(401);
    expect((await link(rec.id, { orderId: 'x' }, { cookie, origin: null })).status).toBe(403);
    expect((await load(rec.id)).currentVersion).toBe(1);
  });

  it('edits and order links over HTTP work and answer with the new version', async () => {
    const rec = await run('pod-reservations-100008', 223);
    const res = await edit(rec.id, { edits: [{ path: 'goods.packagesTotal', value: 10 }] });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ changed: true, versionNo: 2, reviewStatus: 'NEEDS_REVIEW' });
    const order = await db.order.findUniqueOrThrow({ where: { dsvOrderId: 'DSV-RD-2026-100008' } });
    const lres = await link(rec.id, { orderId: order.id });
    expect(lres.status).toBe(200);
    // already matched by its printed reference: nothing to do
    expect(await lres.json()).toMatchObject({ changed: false, dsvOrderId: 'DSV-RD-2026-100008' });
  });

  it('a record that is still being read cannot be edited (409)', async () => {
    const { record } = await createCmr(captureInput({ pages: [page(224)] }), { db });
    const res = await edit(record.id, { edits: [{ path: 'consignee.name', value: 'x' }] });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('NOT_REVIEWABLE');
  });
});

describe('GET /api/internal/office/orders', () => {
  it('ranks orders for a name fragment, at most 10, with the fields the panel needs', async () => {
    const res = await search('warta');
    expect(res.status).toBe(200);
    const list = (await res.json()) as { id: string; dsvOrderId: string; consigneeName: string | null; deliveryCity: string | null; plannedPickupDate: string; score: number }[];
    expect(list.length).toBeGreaterThan(0);
    expect(list.length).toBeLessThanOrEqual(10);
    expect(list[0]).toMatchObject({ dsvOrderId: 'DSV-RD-2026-100002', deliveryCity: 'Poznań' });
    expect(Object.keys(list[0]!).sort()).toEqual(
      ['consigneeName', 'deliveryCity', 'dsvOrderId', 'id', 'plannedPickupDate', 'score'].sort(),
    );
    for (let i = 1; i < list.length; i++) expect(list[i - 1]!.score).toBeGreaterThanOrEqual(list[i]!.score);
  });

  it('finds an order by number, requires a query of 1 to 100 characters and a session', async () => {
    const byNumber = (await (await search('100010')).json()) as { dsvOrderId: string }[];
    expect(byNumber[0]!.dsvOrderId).toBe('DSV-RD-2026-100010');
    expect((await search('')).status).toBe(400);
    expect((await search('x'.repeat(101))).status).toBe(400);
    expect((await search('warta', false)).status).toBe(401);
  });
});
