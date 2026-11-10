import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { createCmr, mutate } from '@/lib/cmr/service';
import { generateApiKey } from '@/lib/api/v1/keys';
import { POST as POST_APPROVE } from '@/app/api/v1/cmrs/[id]/approve/route';
import { POST as POST_REJECT } from '@/app/api/v1/cmrs/[id]/reject/route';
import { POST as POST_ORDER } from '@/app/api/v1/orders/route';
import { POST as POST_CMRS } from '@/app/api/v1/cmrs/route';
import { GET as GET_PDF } from '@/app/api/v1/cmrs/[id]/pdf/route';
import { captureInput, TEST_URL } from './helpers';

// FR-API-02, D-13, D-22: the write side of /api/v1 (approve, reject, order upsert, 501 stubs).

process.env.DATABASE_URL = TEST_URL;

const db = createPrismaClient(TEST_URL, 8);
const suffix = randomBytes(4).toString('hex');
const KEY_NAME = `api-write-${suffix}`;
const notify = vi.fn();

let apiKey = '';
let keyId = '';
let ipCounter = 0;
const nextIp = () => `10.77.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;
const orderIds: string[] = [];

type Handler = (
  req: Request,
  ctx?: { params: Promise<Record<string, string>> },
) => Promise<Response>;

async function call(
  handler: Handler,
  path: string,
  opts: {
    params?: Record<string, string>;
    body?: unknown;
    rawBody?: string;
    key?: string | null;
    method?: string;
  } = {},
) {
  const headers: Record<string, string> = { 'x-forwarded-for': nextIp() };
  const key = opts.key === undefined ? apiKey : opts.key;
  if (key) headers.authorization = `Bearer ${key}`;
  let body: string | undefined;
  if (opts.rawBody !== undefined) body = opts.rawBody;
  else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['content-type'] = 'application/json';
  }
  return handler(
    new Request(`http://localhost:3000${path}`, { method: opts.method ?? 'POST', headers, body }),
    {
      params: Promise.resolve(opts.params ?? {}),
    },
  );
}

async function newOrder() {
  const o = await db.order.create({
    data: {
      dsvOrderId: `DSV-WR-${suffix}-${orderIds.length + 1}`,
      sender: {
        name: 'Absender Test GmbH',
        address: 'Weg 1',
        postcode: '10115',
        city: 'Berlin',
        countryIso2: 'DE',
      },
      consignee: {
        name: 'Empfaenger Test BV',
        address: 'Straat 2',
        postcode: '3011',
        city: 'Rotterdam',
        countryIso2: 'NL',
      },
      carrier: {
        name: 'Fuhrmann Test Kft.',
        address: 'Ut 3',
        postcode: '1011',
        city: 'Budapest',
        countryIso2: 'HU',
      },
      takingOverPlace: { name: 'Absender Test GmbH', city: 'Berlin', countryIso2: 'DE' },
      deliveryPlace: { name: 'Empfaenger Test BV', city: 'Rotterdam', countryIso2: 'NL' },
      plannedPickupDate: new Date('2026-11-12T08:00:00Z'),
      goods: [
        { marks: 'A', packages: 1, packing: 'pallets', nature: 'Test goods', grossWeightKg: 10 },
      ],
    },
  });
  orderIds.push(o.id);
  return o;
}

async function reviewable(orderId: string | null = null, flagCodes: string[] = []) {
  const { record } = await createCmr(captureInput(), { db, notify });
  await mutate(
    record.id,
    { kind: 'system', label: 'system' },
    () => ({
      events: [],
      projection: { reviewStatus: 'NEEDS_REVIEW', flagCodes, ...(orderId ? { orderId } : {}) },
    }),
    { db, notify },
  );
  return record;
}

beforeAll(async () => {
  await getBoss();
  const k = generateApiKey();
  const row = await db.apiKey.create({ data: { name: KEY_NAME, hash: k.hash, prefix: k.prefix } });
  apiKey = k.key;
  keyId = row.id;
});

// The test database is shared with files that count Order rows (demo-reset), so orders created here
// are removed as soon as each test is done.
async function dropOrders() {
  const upserted = await db.order.findMany({
    where: { dsvOrderId: { startsWith: `UP-${suffix}` } },
    select: { id: true },
  });
  const ids = [...new Set([...orderIds, ...upserted.map((o) => o.id)])];
  await db.cmrRecord.updateMany({ where: { orderId: { in: ids } }, data: { orderId: null } });
  await db.order.deleteMany({ where: { id: { in: ids } } });
  orderIds.length = 0;
}

afterEach(dropOrders);

afterAll(async () => {
  await dropOrders();
  await db.apiKey.deleteMany({ where: { id: keyId } });
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

type CmrBody = { id: string; status: string; decidedAt: string | null };
type ErrBody = { error: { code: string; message: string; details?: unknown } };

describe('POST /api/v1/cmrs/{id}/approve', () => {
  it('401 without a key or with a wrong key', async () => {
    const rec = await reviewable();
    for (const key of [null, 'cmr_nope']) {
      const res = await call(POST_APPROVE, `/api/v1/cmrs/${rec.id}/approve`, {
        params: { id: rec.id },
        key,
      });
      expect(res.status).toBe(401);
    }
  });

  it('404 NOT_FOUND for an unknown id', async () => {
    const res = await call(POST_APPROVE, '/api/v1/cmrs/nope/approve', { params: { id: 'nope' } });
    expect(res.status).toBe(404);
    expect(((await res.json()) as ErrBody).error.code).toBe('NOT_FOUND');
  });

  it('409 NOT_REVIEWABLE while the record is PROCESSING', async () => {
    const { record } = await createCmr(captureInput(), { db, notify });
    const res = await call(POST_APPROVE, `/api/v1/cmrs/${record.id}/approve`, {
      params: { id: record.id },
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as ErrBody).error.code).toBe('NOT_REVIEWABLE');
  });

  it('422 BLOCKING_FLAGS refuses approval and writes nothing', async () => {
    const rec = await reviewable(null, ['POD_INCOMPLETE']);
    const before = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
    const res = await call(POST_APPROVE, `/api/v1/cmrs/${rec.id}/approve`, {
      params: { id: rec.id },
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as ErrBody).error.code).toBe('BLOCKING_FLAGS');
    const after = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
    expect(after.headSeq).toBe(before.headSeq);
    expect(after.reviewStatus).toBe('NEEDS_REVIEW');
  });

  it('400 for a malformed body, but an empty body is accepted', async () => {
    const rec = await reviewable();
    const bad = await call(POST_APPROVE, `/api/v1/cmrs/${rec.id}/approve`, {
      params: { id: rec.id },
      rawBody: '{oops',
    });
    expect(bad.status).toBe(400);
    const tooLong = await call(POST_APPROVE, `/api/v1/cmrs/${rec.id}/approve`, {
      params: { id: rec.id },
      body: { note: 'x'.repeat(501) },
    });
    expect(tooLong.status).toBe(400);
    const ok = await call(POST_APPROVE, `/api/v1/cmrs/${rec.id}/approve`, {
      params: { id: rec.id },
    });
    expect(ok.status).toBe(200);
  });

  it('approves: same JSON as GET, actor api_client with the key name, by api, podStatus APPROVED; repeat is a no-op', async () => {
    const order = await newOrder();
    const rec = await reviewable(order.id);
    const res = await call(POST_APPROVE, `/api/v1/cmrs/${rec.id}/approve`, {
      params: { id: rec.id },
      body: { note: 'checked by erp' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as CmrBody;
    expect(body).toMatchObject({ id: rec.id, status: 'APPROVED' });

    const events = await db.auditEvent.findMany({ where: { cmrId: rec.id, type: 'approved' } });
    expect(events).toHaveLength(1);
    expect(events[0]?.actor).toMatchObject({ kind: 'api_client' });
    expect(events[0]?.payload).toMatchObject({ by: 'api', note: 'checked by erp' });
    const profile = await db.actorProfile.findUniqueOrThrow({
      where: { id: (events[0]?.actor as { ref: string }).ref },
    });
    expect(profile.label).toBe(KEY_NAME);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).podStatus).toBe(
      'APPROVED',
    );

    const again = await call(POST_APPROVE, `/api/v1/cmrs/${rec.id}/approve`, {
      params: { id: rec.id },
    });
    expect(again.status).toBe(200);
    expect(await db.auditEvent.count({ where: { cmrId: rec.id, type: 'approved' } })).toBe(1);
  });
});

describe('POST /api/v1/cmrs/{id}/reject', () => {
  it('401 without a key; 404 for an unknown id', async () => {
    const rec = await reviewable();
    const noKey = await call(POST_REJECT, `/api/v1/cmrs/${rec.id}/reject`, {
      params: { id: rec.id },
      body: { reason: 'blurry' },
      key: null,
    });
    expect(noKey.status).toBe(401);
    const missing = await call(POST_REJECT, '/api/v1/cmrs/nope/reject', {
      params: { id: 'nope' },
      body: { reason: 'blurry' },
    });
    expect(missing.status).toBe(404);
  });

  it('400 when the reason is missing, too short or too long', async () => {
    const rec = await reviewable();
    for (const body of [{}, { reason: 'no' }, { reason: 'x'.repeat(501) }]) {
      const res = await call(POST_REJECT, `/api/v1/cmrs/${rec.id}/reject`, {
        params: { id: rec.id },
        body,
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as ErrBody).error.code).toBe('VALIDATION_ERROR');
    }
    expect(await db.auditEvent.count({ where: { cmrId: rec.id, type: 'rejected' } })).toBe(0);
  });

  it('409 NOT_REVIEWABLE while PROCESSING', async () => {
    const { record } = await createCmr(captureInput(), { db, notify });
    const res = await call(POST_REJECT, `/api/v1/cmrs/${record.id}/reject`, {
      params: { id: record.id },
      body: { reason: 'blurry' },
    });
    expect(res.status).toBe(409);
  });

  it('rejects: REJECTED with the reason, actor api_client, by api', async () => {
    const rec = await reviewable();
    const res = await call(POST_REJECT, `/api/v1/cmrs/${rec.id}/reject`, {
      params: { id: rec.id },
      body: { reason: '  Stamp missing  ' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as CmrBody;
    expect(body).toMatchObject({ id: rec.id, status: 'REJECTED' });
    const ev = await db.auditEvent.findFirstOrThrow({ where: { cmrId: rec.id, type: 'rejected' } });
    expect(ev.actor).toMatchObject({ kind: 'api_client' });
    expect(ev.payload).toMatchObject({ by: 'api', reason: 'Stamp missing' });
  });
});

const party = (name: string, city: string, countryIso2: string) => ({
  name,
  address: 'Teststrasse 1',
  postcode: '12345',
  city,
  countryIso2,
});
const orderBody = (id: string, extra: Record<string, unknown> = {}) => ({
  dsvOrderId: id,
  customerRef: 'CUST-9',
  sender: party('Absender Test GmbH', 'Berlin', 'DE'),
  consignee: party('Empfaenger Test BV', 'Rotterdam', 'NL'),
  carrier: party('Fuhrmann Test Kft.', 'Budapest', 'HU'),
  takingOverPlace: party('Absender Test GmbH', 'Berlin', 'DE'),
  deliveryPlace: party('Empfaenger Test BV', 'Rotterdam', 'NL'),
  plannedPickupDate: '2026-11-12T08:00:00.000Z',
  goods: [
    { marks: 'A', packages: 2, packing: 'pallets', nature: 'Test goods', grossWeightKg: 55.5 },
  ],
  tractorPlate: 'T-TEST 1',
  ...extra,
});

describe('POST /api/v1/orders (upsert)', () => {
  it('401 without a key', async () => {
    const res = await call(POST_ORDER, '/api/v1/orders', {
      body: orderBody(`UP-${suffix}-a`),
      key: null,
    });
    expect(res.status).toBe(401);
  });

  it('201 for a new order, 200 for the same id with updated fields; podStatus is never changed', async () => {
    const id = `UP-${suffix}-b`;
    const created = await call(POST_ORDER, '/api/v1/orders', { body: orderBody(id) });
    expect(created.status).toBe(201);
    const c = (await created.json()) as {
      dsvOrderId: string;
      podStatus: string;
      tractorPlate: string | null;
      dangerousGoods: boolean;
    };
    expect(c).toMatchObject({
      dsvOrderId: id,
      podStatus: 'NONE',
      tractorPlate: 'T-TEST 1',
      dangerousGoods: false,
    });

    // a delivery proof gets approved: podStatus becomes APPROVED
    const row = await db.order.findUniqueOrThrow({ where: { dsvOrderId: id } });
    orderIds.push(row.id);
    const rec = await reviewable(row.id);
    expect(
      (await call(POST_APPROVE, `/api/v1/cmrs/${rec.id}/approve`, { params: { id: rec.id } }))
        .status,
    ).toBe(200);
    expect((await db.order.findUniqueOrThrow({ where: { id: row.id } })).podStatus).toBe(
      'APPROVED',
    );

    const updated = await call(POST_ORDER, '/api/v1/orders', {
      body: orderBody(id, {
        tractorPlate: undefined,
        trailerPlate: 'A-TEST 2',
        dangerousGoods: true,
      }),
    });
    expect(updated.status).toBe(200);
    const u = (await updated.json()) as {
      podStatus: string;
      tractorPlate: string | null;
      trailerPlate: string | null;
      dangerousGoods: boolean;
      cmrIds: string[];
    };
    expect(u).toMatchObject({
      podStatus: 'APPROVED',
      tractorPlate: null,
      trailerPlate: 'A-TEST 2',
      dangerousGoods: true,
    });
    expect(u.cmrIds).toEqual([rec.id]);
    expect(await db.order.count({ where: { dsvOrderId: id } })).toBe(1);
  });

  it('refuses a podStatus input and unknown keys (strict schema, 400)', async () => {
    for (const extra of [{ podStatus: 'APPROVED' }, { surprise: 1 }]) {
      const res = await call(POST_ORDER, '/api/v1/orders', {
        body: orderBody(`UP-${suffix}-c`, extra),
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as ErrBody).error.code).toBe('VALIDATION_ERROR');
    }
    expect(await db.order.count({ where: { dsvOrderId: `UP-${suffix}-c` } })).toBe(0);
  });

  it('422 UNKNOWN_COUNTRY for a code outside the known list', async () => {
    const res = await call(POST_ORDER, '/api/v1/orders', {
      body: orderBody(`UP-${suffix}-d`, { carrier: party('Fuhrmann Test Kft.', 'Nowhere', 'QQ') }),
    });
    expect(res.status).toBe(422);
    const err = (await res.json()) as ErrBody;
    expect(err.error.code).toBe('UNKNOWN_COUNTRY');
    expect(await db.order.count({ where: { dsvOrderId: `UP-${suffix}-d` } })).toBe(0);
  });

  it('validates the id pattern, the date and caps goods at 50 lines', async () => {
    const line = { marks: 'A', packages: 1, packing: 'box', nature: 'x', grossWeightKg: 1 };
    const cases = [
      orderBody('x y'),
      orderBody('ab'),
      orderBody(`UP-${suffix}-e`, { plannedPickupDate: 'tomorrow' }),
      orderBody(`UP-${suffix}-e`, { goods: Array.from({ length: 51 }, () => line) }),
    ];
    for (const b of cases) {
      expect((await call(POST_ORDER, '/api/v1/orders', { body: b })).status).toBe(400);
    }
    const ok = await call(POST_ORDER, '/api/v1/orders', {
      body: orderBody(`UP-${suffix}-f`, { goods: Array.from({ length: 50 }, () => line) }),
    });
    expect(ok.status).toBe(201);
  });
});

describe('planned endpoints answer 501 (D-22)', () => {
  it('POST /cmrs and GET /cmrs/{id}/pdf: NOT_IMPLEMENTED with plannedPhase 3; 401 without a key', async () => {
    const created = await call(POST_CMRS, '/api/v1/cmrs', { body: { dsvOrderId: 'DSV-1' } });
    expect(created.status).toBe(501);
    expect(((await created.json()) as ErrBody).error).toMatchObject({
      code: 'NOT_IMPLEMENTED',
      details: { plannedPhase: 3 },
    });
    const pdf = await call(GET_PDF, '/api/v1/cmrs/x/pdf', { params: { id: 'x' }, method: 'GET' });
    expect(pdf.status).toBe(501);
    expect(((await pdf.json()) as ErrBody).error).toMatchObject({
      code: 'NOT_IMPLEMENTED',
      details: { plannedPhase: 3 },
    });

    expect(
      (await call(POST_CMRS, '/api/v1/cmrs', { body: { dsvOrderId: 'DSV-1' }, key: null })).status,
    ).toBe(401);
    expect(
      (await call(GET_PDF, '/api/v1/cmrs/x/pdf', { params: { id: 'x' }, method: 'GET', key: null }))
        .status,
    ).toBe(401);
  });
});
