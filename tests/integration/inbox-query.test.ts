import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { createCmr, mutate } from '@/lib/cmr/service';
import { parseInboxFilters, queryInbox } from '@/lib/office/inbox-query';
import { captureInput, TEST_URL } from './helpers';

process.env.DATABASE_URL = TEST_URL;
const db = createPrismaClient(TEST_URL, 8);
const SYSTEM = { kind: 'system', label: 'system' } as const;

type Spec = {
  consignee: string;
  orderRef: string | null;
  status: 'NEEDS_REVIEW' | 'APPROVED' | 'REJECTED' | 'PROCESSING';
  flags: string[];
  moment: 'DELIVERY_POD' | 'PICKUP' | 'TERMINAL_ARRIVAL';
};

const tag = 'IQ' + Date.now();
const ids: Record<string, { id: string; publicId: string }> = {};

async function make(key: string, s: Spec) {
  const { record } = await createCmr(captureInput({ moment: s.moment }), { db });
  ids[key] = { id: record.id, publicId: record.publicId };
  if (s.status !== 'PROCESSING') {
    await mutate(
      record.id,
      SYSTEM,
      () => ({
        events: [],
        projection: {
          // The kernel refuses a system approval (SPEC 24.4): APPROVED is set on the plain projection below.
          reviewStatus: s.status === 'APPROVED' ? 'NEEDS_REVIEW' : s.status,
          flagCodes: s.flags,
          consigneeName: s.consignee,
          orderRef: s.orderRef,
          deliveryCity: 'Poznań',
          pipelineState: 'DONE',
        },
      }),
      { db },
    );
    if (s.status === 'APPROVED') {
      await db.cmrRecord.update({ where: { id: record.id }, data: { reviewStatus: 'APPROVED', decidedBy: 'office' } });
    }
  }
}

describe('inbox query (FR-O-02)', () => {
  beforeAll(async () => {
    await getBoss();
    await make('review', { consignee: `${tag} Alpha GmbH`, orderRef: 'DSV-RD-2026-100001', status: 'NEEDS_REVIEW', flags: ['ORDER_UNMATCHED'], moment: 'DELIVERY_POD' });
    await make('review2', { consignee: `${tag} Beta BV`, orderRef: null, status: 'NEEDS_REVIEW', flags: ['LOW_CONFIDENCE', 'RESERVATIONS_DELIVERY'], moment: 'PICKUP' });
    await make('approved', { consignee: `${tag} Gamma SA`, orderRef: 'DSV-RD-2026-100002', status: 'APPROVED', flags: [], moment: 'DELIVERY_POD' });
    await make('rejected', { consignee: `${tag} Delta Sp`, orderRef: 'DSV-RD-2026-100003', status: 'REJECTED', flags: ['NOT_A_CMR'], moment: 'TERMINAL_ARRIVAL' });
    await make('processing', { consignee: '', orderRef: null, status: 'PROCESSING', flags: [], moment: 'DELIVERY_POD' });
  });

  afterAll(async () => {
    await (await getBoss()).stop({ graceful: false });
    await db.$disconnect();
  });

  const mine = (rows: { id: string }[]) => rows.filter((r) => Object.values(ids).some((v) => v.id === r.id));

  it('defaults to NEEDS_REVIEW', async () => {
    const filters = parseInboxFilters(new URLSearchParams());
    expect(filters.status).toBe('NEEDS_REVIEW');
    const { rows } = await queryInbox(filters, db);
    expect(rows.every((r) => r.reviewStatus === 'NEEDS_REVIEW')).toBe(true);
    expect(mine(rows).map((r) => r.id).sort()).toEqual([ids.review!.id, ids.review2!.id].sort());
  });

  it('filters by status, ALL includes every state', async () => {
    const approved = await queryInbox(parseInboxFilters({ status: 'APPROVED', q: tag }), db);
    expect(approved.rows.map((r) => r.id)).toEqual([ids.approved!.id]);
    const rejected = await queryInbox(parseInboxFilters({ status: 'REJECTED', q: tag }), db);
    expect(rejected.rows.map((r) => r.id)).toEqual([ids.rejected!.id]);
    const all = await queryInbox(parseInboxFilters({ status: 'ALL', take: '200' }), db);
    expect(mine(all.rows)).toHaveLength(5);
    const processing = await queryInbox(parseInboxFilters({ status: 'PROCESSING', take: '200' }), db);
    expect(mine(processing.rows).map((r) => r.id)).toEqual([ids.processing!.id]);
  });

  it('filters by flag, moment and origin', async () => {
    const byFlag = await queryInbox(parseInboxFilters({ status: 'ALL', flag: 'LOW_CONFIDENCE' }), db);
    expect(mine(byFlag.rows).map((r) => r.id)).toEqual([ids.review2!.id]);
    const byMoment = await queryInbox(parseInboxFilters({ status: 'ALL', moment: 'TERMINAL_ARRIVAL', q: tag }), db);
    expect(byMoment.rows.map((r) => r.id)).toEqual([ids.rejected!.id]);
    const byOrigin = await queryInbox(parseInboxFilters({ status: 'ALL', origin: 'DIGITAL', q: tag }), db);
    expect(byOrigin.rows).toHaveLength(0);
    const paper = await queryInbox(parseInboxFilters({ status: 'ALL', origin: 'PAPER', q: tag }), db);
    expect(paper.rows).toHaveLength(4);
  });

  it('free text matches receipt number, order reference and consignee, case-insensitively', async () => {
    const byConsignee = await queryInbox(parseInboxFilters({ status: 'ALL', q: `${tag.toLowerCase()} alpha` }), db);
    expect(byConsignee.rows.map((r) => r.id)).toEqual([ids.review!.id]);
    const byOrder = await queryInbox(parseInboxFilters({ status: 'ALL', q: 'dsv-rd-2026-100002' }), db);
    expect(byOrder.rows.map((r) => r.id)).toContain(ids.approved!.id);
    const byReceipt = await queryInbox(parseInboxFilters({ status: 'ALL', q: ids.review2!.publicId }), db);
    expect(byReceipt.rows.map((r) => r.id)).toEqual([ids.review2!.id]);
  });

  it('date range is inclusive of the end day', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const inRange = await queryInbox(parseInboxFilters({ status: 'ALL', from: today, to: today, q: tag }), db);
    expect(inRange.rows).toHaveLength(4);
    const past = await queryInbox(parseInboxFilters({ status: 'ALL', from: '2000-01-01', to: '2000-01-31', q: tag }), db);
    expect(past.rows).toHaveLength(0);
  });

  it('take limits the page and reports hasMore', async () => {
    const page = await queryInbox(parseInboxFilters({ status: 'ALL', take: '2' }), db);
    expect(page.rows).toHaveLength(2);
    expect(page.hasMore).toBe(true);
  });

  it('a mangled URL parameter falls back instead of failing', () => {
    const f = parseInboxFilters({ status: 'NOPE', flag: 'X', take: '99999', from: 'yesterday' });
    expect(f.status).toBe('NEEDS_REVIEW');
    expect(f.flag).toBeUndefined();
    expect(f.from).toBeUndefined();
    expect(f.take).toBe(50);
  });

  it('noFlags marks a fully read review item without any flag, and nothing else (a hint, not a decision)', async () => {
    const { rows } = await queryInbox(parseInboxFilters({ status: 'ALL', q: tag }), db);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r.noFlags]));
    expect(byId[ids.review!.id]).toBe(false); // has a flag
    expect(byId[ids.review2!.id]).toBe(false);
    expect(byId[ids.approved!.id]).toBe(false); // not in review
    expect(byId[ids.rejected!.id]).toBe(false);

    const clean = await createCmr(captureInput(), { db });
    const q = `NF${Date.now()} Clean GmbH`;
    const project = (pipelineState: 'RECEIVED' | 'DONE') =>
      mutate(
        clean.record.id,
        SYSTEM,
        () => ({ events: [], projection: { reviewStatus: 'NEEDS_REVIEW', flagCodes: [], consigneeName: q, pipelineState } }),
        { db },
      );
    await project('RECEIVED');
    expect((await queryInbox(parseInboxFilters({ status: 'ALL', q }), db)).rows[0]!.noFlags).toBe(false);
    await project('DONE');
    expect((await queryInbox(parseInboxFilters({ status: 'ALL', q }), db)).rows[0]!.noFlags).toBe(true);
  });

  it('result rows carry only table columns (no extraction, no blobs)', async () => {
    const { rows } = await queryInbox(parseInboxFilters({ status: 'ALL', q: tag }), db);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(Object.keys(r).sort()).toEqual(
        ['captureMoment', 'consigneeName', 'createdAt', 'decidedBy', 'deliveryCity', 'flagCodes', 'id', 'matchScore', 'noFlags', 'orderRef', 'origin', 'publicId', 'reviewStatus', 'routeVerdict'].sort(),
      );
      expect(r).not.toHaveProperty('extraction');
    }
  });

  it('rows carry the stored routeVerdict column, null when no check ran (D-07)', async () => {
    await db.cmrRecord.update({ where: { id: ids.review!.id }, data: { routeVerdict: 'PRINT_REQUIRED' } });
    const { rows } = await queryInbox(parseInboxFilters({ status: 'ALL', q: tag }), db);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r.routeVerdict]));
    expect(byId[ids.review!.id]).toBe('PRINT_REQUIRED');
    expect(byId[ids.review2!.id]).toBeNull();
  });
});
