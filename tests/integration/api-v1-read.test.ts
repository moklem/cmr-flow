import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { createCmr, mutate } from '@/lib/cmr/service';
import { approveRecord } from '@/lib/cmr/review';
import { emptyCmrFields } from '@/lib/cmr/schema';
import { generateApiKey } from '@/lib/api/v1/keys';
import { serializeEvent } from '@/lib/api/v1/serialize';
import { GET as GET_ORDER } from '@/app/api/v1/orders/[dsvOrderId]/route';
import { GET as GET_LIST } from '@/app/api/v1/cmrs/route';
import { GET as GET_CMR } from '@/app/api/v1/cmrs/[id]/route';
import { GET as GET_VERSIONS } from '@/app/api/v1/cmrs/[id]/versions/route';
import { GET as GET_EVENTS } from '@/app/api/v1/cmrs/[id]/events/route';
import { GET as GET_VERIFY } from '@/app/api/v1/cmrs/[id]/verify/route';
import { GET as GET_FILE } from '@/app/api/v1/cmrs/[id]/files/[fileId]/route';
import { captureInput, page, TEST_URL } from './helpers';

// FR-API-01, FR-API-02, D-22: the read side of /api/v1.

process.env.DATABASE_URL = TEST_URL;

const db = createPrismaClient(TEST_URL, 8);
const suffix = randomBytes(4).toString('hex');
const DRIVER_NAME = `Zelda Quirinus ${suffix}`;
const LINK_TOKEN = `cap-link-token-${suffix}`;
const DEVICE_ID = `device-${suffix}`;
const CLERK = { username: 'clerk-anna' };
const OFFICE = { kind: 'office_user', label: 'clerk-anna' } as const;
const OVERRIDE_REASON = 'Driver reports detour';
const notify = vi.fn();

let apiKey = '';
let keyId = '';
let ipCounter = 0;
const nextIp = () => `10.88.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

const orderIds: string[] = [];
const bodies: string[] = [];

type Handler = (req: Request, ctx?: { params: Promise<Record<string, string>> }) => Promise<Response>;

async function call(handler: Handler, path: string, params: Record<string, string> = {}, key: string | null = apiKey) {
  const headers: Record<string, string> = { 'x-forwarded-for': nextIp() };
  if (key) headers.authorization = `Bearer ${key}`;
  const res = await handler(new Request(`http://localhost:3000${path}`, { headers }), {
    params: Promise.resolve(params),
  });
  return res;
}

async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  const text = await res.text();
  bodies.push(text);
  return JSON.parse(text) as T;
}

let seq = 0;
async function newOrder(extra: { sender?: object } = {}) {
  const o = await db.order.create({
    data: {
      dsvOrderId: `DSV-API-${suffix}-${++seq}`,
      customerRef: 'CUST-1',
      sender: extra.sender ?? { name: 'Absender Test GmbH', address: 'Weg 1', postcode: '10115', city: 'Berlin', countryIso2: 'DE' },
      consignee: { name: 'Empfaenger Test BV', address: 'Straat 2', postcode: '3011', city: 'Rotterdam', countryIso2: 'NL' },
      carrier: { name: 'Fuhrmann Test Kft.', address: 'Ut 3', postcode: '1011', city: 'Budapest', countryIso2: 'HU' },
      takingOverPlace: { name: 'Absender Test GmbH', city: 'Berlin', countryIso2: 'DE' },
      deliveryPlace: { name: 'Empfaenger Test BV', city: 'Rotterdam', countryIso2: 'NL', openingHours: '08-17' },
      plannedPickupDate: new Date('2026-11-12T08:00:00Z'),
      goods: [{ marks: 'A', packages: 3, packing: 'pallets', nature: 'Test goods', grossWeightKg: 120.5 }],
      tractorPlate: 'T-TEST 1',
      payments: { payer: 'sender', text: 'free' },
    },
  });
  orderIds.push(o.id);
  return o;
}

async function newRecord(orderId: string | null, opts: { pages?: number } = {}) {
  const pages = Array.from({ length: opts.pages ?? 1 }, (_, i) => page(i + 1 + seq));
  const { record } = await createCmr(
    captureInput({
      captureLinkToken: LINK_TOKEN,
      actor: { kind: 'field_user', label: DRIVER_NAME, deviceId: DEVICE_ID, locale: 'en' },
      pages,
    }),
    { db, notify },
  );
  if (orderId) {
    await mutate(
      record.id,
      { kind: 'system', label: 'system' },
      () => ({ events: [], projection: { orderId, reviewStatus: 'NEEDS_REVIEW', flagCodes: [] } }),
      { db, notify },
    );
  }
  return record;
}

beforeAll(async () => {
  await getBoss();
  const k = generateApiKey();
  const row = await db.apiKey.create({ data: { name: `api-read-${suffix}`, hash: k.hash, prefix: k.prefix } });
  apiKey = k.key;
  keyId = row.id;
});

afterAll(async () => {
  await db.cmrRecord.updateMany({ where: { orderId: { in: orderIds } }, data: { orderId: null } });
  await db.order.deleteMany({ where: { id: { in: orderIds } } });
  await db.apiKey.deleteMany({ where: { id: keyId } });
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('GET /api/v1/orders/{dsvOrderId}', () => {
  it('returns the order, podStatus and the linked cmr ids; unknown id is 404 ORDER_NOT_FOUND', async () => {
    const order = await newOrder();
    const rec = await newRecord(order.id);
    const res = await call(GET_ORDER, `/api/v1/orders/${order.dsvOrderId}`, { dsvOrderId: order.dsvOrderId });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await json<{
      dsvOrderId: string;
      podStatus: string;
      cmrIds: string[];
      sender: { name: string };
      goods: { grossWeightKg: number }[];
      payments: { payer: string } | null;
      plannedPickupDate: string;
    }>(res);
    expect(body.dsvOrderId).toBe(order.dsvOrderId);
    expect(body.podStatus).toBe('CAPTURED');
    expect(body.cmrIds).toEqual([rec.id]);
    expect(body.sender.name).toBe('Absender Test GmbH');
    expect(body.goods[0]?.grossWeightKg).toBe(120.5);
    expect(body.payments?.payer).toBe('sender');
    expect(body.plannedPickupDate).toBe('2026-11-12T08:00:00.000Z');

    const missing = await call(GET_ORDER, '/api/v1/orders/nope', { dsvOrderId: 'nope' });
    expect(missing.status).toBe(404);
    expect((await json<{ error: { code: string } }>(missing)).error.code).toBe('ORDER_NOT_FOUND');
  });

  it('answers 401 without a key', async () => {
    const res = await call(GET_ORDER, '/api/v1/orders/x', { dsvOrderId: 'x' }, null);
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe('Bearer');
  });
});

describe('GET /api/v1/cmrs (changes feed)', () => {
  it('orders by (updatedAt, id), pages without repeat or gap even when records appear in between', async () => {
    const order = await newOrder();
    const first = [await newRecord(order.id), await newRecord(order.id), await newRecord(order.id)];
    const listPath = (extra: string) => `/api/v1/cmrs?dsvOrderId=${order.dsvOrderId}${extra}`;

    const p1 = await json<{ items: { id: string; updatedAt: string }[]; nextCursor: string | null }>(
      await call(GET_LIST, listPath('&limit=2')),
    );
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).not.toBeNull();

    // a new record appears (and an old one is not touched) between the two requests
    const late = await newRecord(order.id);

    const p2 = await json<{ items: { id: string; updatedAt: string }[]; nextCursor: string | null }>(
      await call(GET_LIST, listPath(`&limit=2&cursor=${encodeURIComponent(p1.nextCursor!)}`)),
    );
    expect(p2.items).toHaveLength(2);
    expect(p2.nextCursor).toBeNull();

    const seen = [...p1.items, ...p2.items].map((i) => i.id);
    expect(new Set(seen).size).toBe(4);
    expect(seen).toEqual([...first.map((r) => r.id), late.id]);
    const times = [...p1.items, ...p2.items].map((i) => Date.parse(i.updatedAt));
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('applies the filters and the since bound', async () => {
    const order = await newOrder();
    const a = await newRecord(order.id);
    await newRecord(order.id);
    await mutate(
      a.id,
      { kind: 'system', label: 'system' },
      () => ({ events: [], projection: { flagCodes: ['DATA_MISMATCH'], flags: [{ code: 'DATA_MISMATCH', severity: 'warn', message: 'x' }] } }),
      { db, notify },
    );
    const q = async (extra: string) =>
      (await json<{ items: { id: string }[] }>(await call(GET_LIST, `/api/v1/cmrs?dsvOrderId=${order.dsvOrderId}${extra}`))).items;

    expect((await q('')).length).toBe(2);
    expect((await q('&flag=DATA_MISMATCH')).map((i) => i.id)).toEqual([a.id]);
    expect((await q('&status=APPROVED')).length).toBe(0);
    expect((await q('&status=NEEDS_REVIEW')).length).toBe(2);
    expect((await q('&origin=DIGITAL')).length).toBe(0);
    expect((await q('&origin=PAPER')).length).toBe(2);
    expect((await q('&since=2999-01-01T00:00:00Z')).length).toBe(0);
    expect((await q('&since=2020-01-01T00:00:00Z')).length).toBe(2);

    const unknown = await json<{ items: unknown[]; nextCursor: string | null }>(
      await call(GET_LIST, '/api/v1/cmrs?dsvOrderId=does-not-exist'),
    );
    expect(unknown).toEqual({ items: [], nextCursor: null });
  });

  it('rejects an invalid cursor, an invalid limit and an invalid status with 400 VALIDATION_ERROR', async () => {
    for (const qs of ['cursor=garbage', 'limit=101', 'limit=0', 'status=BOGUS', 'since=yesterday']) {
      const res = await call(GET_LIST, `/api/v1/cmrs?${qs}`);
      expect(res.status, qs).toBe(400);
      expect((await json<{ error: { code: string } }>(res)).error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('defaults to 50 items per page and never more than the limit', async () => {
    const res = await json<{ items: unknown[]; nextCursor: string | null }>(await call(GET_LIST, '/api/v1/cmrs'));
    expect(res.items.length).toBeLessThanOrEqual(50);
  });
});

describe('GET /api/v1/cmrs/{id} and its sub-resources', () => {
  let orderId = '';
  let dsvOrderId = '';
  let cmrId = '';
  let publicId = '';
  let statusToken = '';
  let fileIds: string[] = [];
  let foreignFileId = '';

  beforeAll(async () => {
    const order = await newOrder();
    orderId = order.id;
    dsvOrderId = order.dsvOrderId;
    const rec = await newRecord(order.id, { pages: 2 });
    cmrId = rec.id;
    publicId = rec.publicId;
    statusToken = rec.statusToken;

    const fields = emptyCmrFields();
    fields.senderInstructions = { value: 'Handle with care', confidence: 0.9, source: 'typed' };
    await mutate(
      cmrId,
      { kind: 'system', label: 'system' },
      () => ({
        version: { data: fields, reason: 'extracted' },
        events: [
          { type: 'matched', payload: { by: 'system', orderId, score: 0.95 } },
          { type: 'flag_added', payload: { code: 'DATA_MISMATCH', severity: 'warn', reason: 'weight differs' } },
        ],
        projection: {
          matchStatus: 'MATCHED',
          matchScore: 0.95,
          orderRef: dsvOrderId,
          flagCodes: ['DATA_MISMATCH'],
          flags: [{ code: 'DATA_MISMATCH', severity: 'warn', message: 'Weight differs', params: { field: 'weight' } }],
          // the kernel stores a route check whose override carries the clerk and a free-text reason
          routeCheck: {
            verdict: 'DIGITAL_OK',
            reasons: [],
            flags: [],
            countries: { start: 'DE', end: 'NL', transit: [], ferry: false },
            route: { distanceKm: 300, durationH: 4, quality: 'routed', overridden: true },
            dataVersion: {
              ecmrPartiesCheckedOn: '2026-10-30',
              euMembersCheckedOn: '2026-10-30',
              rulesCheckedOn: '2026-10-30',
              rulesVersion: '1',
              oldestCheckedOn: '2026-10-30',
            },
            evaluatedAt: '2026-11-10T08:00:00.000Z',
            transportDate: '2026-11-10',
            override: { transit: ['BA'], reason: OVERRIDE_REASON, by: 'clerk-anna', at: '2026-11-10T08:05:00.000Z' },
          },
          routeVerdict: 'DIGITAL_OK',
        },
      }),
      { db, notify },
    );
    await mutate(
      cmrId,
      OFFICE,
      () => ({ events: [{ type: 'route_override', payload: { transit: ['BA'], reason: OVERRIDE_REASON, previous: ['RS'] } }] }),
      { db, notify },
    );
    // a free-text approval note goes through the normal approve path
    await mutate(
      cmrId,
      { kind: 'system', label: 'system' },
      () => ({ events: [], projection: { flagCodes: [], flags: [] } }),
      { db, notify },
    );
    await approveRecord(cmrId, CLERK, 'Checked by the clerk', db);

    fileIds = (await db.fileRef.findMany({ where: { cmrId }, orderBy: { page: 'asc' }, select: { id: true } })).map((f) => f.id);
    const other = await newRecord(null);
    foreignFileId = (await db.fileRef.findFirstOrThrow({ where: { cmrId: other.id }, select: { id: true } })).id;
  });

  it('returns the full record: fields, flags, route check, match, hashes and the file list', async () => {
    const res = await call(GET_CMR, `/api/v1/cmrs/${cmrId}`, { id: cmrId });
    expect(res.status).toBe(200);
    const body = await json<{
      id: string;
      publicId: string;
      status: string;
      dsvOrderId: string;
      fields: { senderInstructions: { value: string } } | null;
      flags: { code: string }[];
      routeCheck: { verdict: string; override: unknown } | null;
      routeVerdict: string;
      match: { status: string; score: number };
      currentVersion: number;
      dataHash: string;
      headSeq: number;
      headHash: string;
      files: { id: string; kind: string; page: number; mime: string; sha256: string; bytes: number }[];
    }>(res);
    expect(body.id).toBe(cmrId);
    expect(body.publicId).toBe(publicId);
    expect(body.status).toBe('APPROVED');
    expect(body.dsvOrderId).toBe(dsvOrderId);
    expect(body.fields?.senderInstructions.value).toBe('Handle with care');
    expect(body.flags.map((f) => f.code)).toEqual([]);
    expect(body.routeVerdict).toBe('DIGITAL_OK');
    expect(body.match).toEqual({ status: 'MATCHED', score: 0.95 });
    expect(body.currentVersion).toBe(1);
    expect(body.dataHash).toMatch(/^[0-9a-f]{64}$/);
    expect(body.headSeq).toBeGreaterThan(3);
    expect(body.headHash).toMatch(/^[0-9a-f]{64}$/);
    expect(body.files.map((f) => f.id)).toEqual(fileIds);
    expect(Object.keys(body.files[0]!).sort()).toEqual(['bytes', 'id', 'kind', 'mime', 'page', 'sha256']);
    // the record-level meta column is never exposed
    expect(Object.keys(body)).not.toContain('meta');
    expect(Object.keys(body)).not.toContain('extraction');
  });

  it('shows the flags of a record that still has them, and fields null while there is no version', async () => {
    const order = await newOrder();
    const rec = await newRecord(order.id);
    await mutate(
      rec.id,
      { kind: 'system', label: 'system' },
      () => ({
        events: [],
        projection: { flagCodes: ['ORDER_SUGGESTED'], flags: [{ code: 'ORDER_SUGGESTED', severity: 'warn', message: 'Check the order' }] },
      }),
      { db, notify },
    );
    const body = await json<{ fields: unknown; dataHash: unknown; flags: { code: string; severity: string; message: string }[] }>(
      await call(GET_CMR, `/api/v1/cmrs/${rec.id}`, { id: rec.id }),
    );
    expect(body.fields).toBeNull();
    expect(body.dataHash).toBeNull();
    expect(body.flags).toEqual([{ code: 'ORDER_SUGGESTED', severity: 'warn', message: 'Check the order' }]);
  });

  it('answers 404 NOT_FOUND for an unknown record on every record route', async () => {
    const id = 'missing-id';
    const paths: [Handler, string, Record<string, string>][] = [
      [GET_CMR, `/api/v1/cmrs/${id}`, { id }],
      [GET_VERSIONS, `/api/v1/cmrs/${id}/versions`, { id }],
      [GET_EVENTS, `/api/v1/cmrs/${id}/events`, { id }],
      [GET_VERIFY, `/api/v1/cmrs/${id}/verify`, { id }],
      [GET_FILE, `/api/v1/cmrs/${id}/files/x`, { id, fileId: 'x' }],
    ];
    for (const [h, p, params] of paths) {
      const res = await call(h, p, params);
      expect(res.status, p).toBe(404);
      expect((await json<{ error: { code: string } }>(res)).error.code).toBe('NOT_FOUND');
    }
  });

  it('lists the versions with their dataHash', async () => {
    const full = await json<{ dataHash: string }>(await call(GET_CMR, `/api/v1/cmrs/${cmrId}`, { id: cmrId }));
    const res = await call(GET_VERSIONS, `/api/v1/cmrs/${cmrId}/versions`, { id: cmrId });
    expect(res.status).toBe(200);
    const body = await json<{ items: { versionNo: number; dataHash: string; actor: Record<string, string>; reason: string }[] }>(res);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]!.versionNo).toBe(1);
    expect(body.items[0]!.dataHash).toBe(full.dataHash);
    expect(body.items[0]!.reason).toBe('extracted');
    expect(Object.keys(body.items[0]!.actor).sort()).toEqual(['kind', 'ref']);
  });

  it('lists the events with actor {ref, kind} and payloads only for the allow-listed types', async () => {
    const res = await call(GET_EVENTS, `/api/v1/cmrs/${cmrId}/events`, { id: cmrId });
    expect(res.status).toBe(200);
    const body = await json<{ items: { seq: number; type: string; actor: Record<string, string>; payload: Record<string, unknown> | null }[] }>(res);
    const types = body.items.map((e) => e.type);
    expect(types[0]).toBe('captured');
    expect(types).toContain('route_override');
    expect(types).toContain('approved');
    expect(body.items.map((e) => e.seq)).toEqual(body.items.map((_, i) => i + 1));
    for (const e of body.items) expect(Object.keys(e.actor).sort()).toEqual(['kind', 'ref']);
    expect(body.items.find((e) => e.type === 'captured')!.payload).toBeNull();
    expect(body.items.find((e) => e.type === 'matched')!.payload).toMatchObject({ score: 0.95 });
    expect(body.items.find((e) => e.type === 'flag_added')!.payload).toMatchObject({ code: 'DATA_MISMATCH' });
    expect(body.items.find((e) => e.type === 'route_override')!.payload).toEqual({ transit: ['BA'] });
  });

  it('reduces the stored route override to {transit, at}: author and reason appear nowhere', async () => {
    const full = await json<{ routeCheck: { override: Record<string, unknown> } }>(
      await call(GET_CMR, `/api/v1/cmrs/${cmrId}`, { id: cmrId }),
    );
    expect(full.routeCheck.override).toEqual({ transit: ['BA'], at: '2026-11-10T08:05:00.000Z' });
    const events = await json<{ items: { type: string; payload: unknown }[] }>(
      await call(GET_EVENTS, `/api/v1/cmrs/${cmrId}/events`, { id: cmrId }),
    );
    expect(events.items.find((e) => e.type === 'route_override')!.payload).toEqual({ transit: ['BA'] });
    // the stored data does carry both strings (so the absence below is meaningful)
    const stored = await db.cmrRecord.findUniqueOrThrow({ where: { id: cmrId }, select: { routeCheck: true } });
    expect(JSON.stringify(stored.routeCheck)).toContain(OVERRIDE_REASON);
    expect(JSON.stringify(stored.routeCheck)).toContain('clerk-anna');
  });

  it('verifies the chain: valid record, all checks true', async () => {
    const res = await call(GET_VERIFY, `/api/v1/cmrs/${cmrId}/verify`, { id: cmrId });
    expect(res.status).toBe(200);
    const body = await json<Record<string, unknown>>(res);
    expect(body).toMatchObject({
      valid: true,
      brokenAtSeq: null,
      versionsValid: true,
      filesValid: true,
      headValid: true,
      anchorsValid: true,
      failures: [],
    });
    expect(body.entries).toBeGreaterThan(3);
    expect(body.headHash).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(body)).not.toContain('problems');
  });

  it('serves the stored bytes with the safe headers; a file of another record is 404', async () => {
    const stored = await db.fileRef.findUniqueOrThrow({ where: { id: fileIds[0]! } });
    const res = await call(GET_FILE, `/api/v1/cmrs/${cmrId}/files/${fileIds[0]}`, { id: cmrId, fileId: fileIds[0]! });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe(stored.mime);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-disposition')).toBe('attachment');
    expect(res.headers.get('etag')).toBe(`"${stored.sha256}"`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.byteLength).toBe(stored.bytes);

    const foreign = await call(GET_FILE, `/api/v1/cmrs/${cmrId}/files/${foreignFileId}`, { id: cmrId, fileId: foreignFileId });
    expect(foreign.status).toBe(404);
    expect((await json<{ error: { code: string } }>(foreign)).error.code).toBe('NOT_FOUND');
  });

  it('never exposes driver name, tokens, attestation, extraction, device id or override author and reason', () => {
    expect(bodies.length).toBeGreaterThan(10);
    const forbidden = [
      DRIVER_NAME,
      DEVICE_ID,
      statusToken,
      LINK_TOKEN,
      'actorName',
      '"attestation"',
      '"extraction"',
      '"statusToken"',
      '"captureLinkToken"',
      '"meta":{"qualityOverrides"',
      'clerk-anna',
      OVERRIDE_REASON,
    ];
    expect(statusToken.length).toBeGreaterThan(10);
    for (const body of bodies) {
      for (const needle of forbidden) expect(body.includes(needle), `body contains ${needle}`).toBe(false);
    }
  });
});

describe('serializeEvent payload allow-list', () => {
  const base = { seq: 1, at: new Date('2026-11-10T08:00:00.000Z'), prevHash: 'GENESIS', hash: 'h' };
  const actor = { ref: 'ref1', kind: 'field_user' };

  it('gives null for captured, even when an old payload carries a name', () => {
    const out = serializeEvent({
      ...base,
      type: 'captured',
      actor,
      payload: { pageCount: 1, attestation: { actorName: 'Zelda Old', signed: true } },
    });
    expect(out.payload).toBeNull();
    expect(JSON.stringify(out)).not.toContain('Zelda Old');
  });

  it('gives null for unknown types and non-object payloads', () => {
    expect(serializeEvent({ ...base, type: 'version_added', actor, payload: { a: 1 } }).payload).toBeNull();
    expect(serializeEvent({ ...base, type: 'approved', actor, payload: 'text' }).payload).toBeNull();
    expect(serializeEvent({ ...base, type: 'approved', actor, payload: null }).payload).toBeNull();
  });

  it('keeps allow-listed payloads but strips name-like keys at any depth', () => {
    const out = serializeEvent({
      ...base,
      type: 'matched',
      actor,
      payload: { orderId: 'o1', nested: { actorName: 'Hidden', keep: 1 }, name: 'Hidden Too' },
    });
    expect(out.payload).toEqual({ orderId: 'o1', nested: { keep: 1 } });
  });

  it('reduces route_override to the transit list and strips the override of route_checked', () => {
    expect(
      serializeEvent({ ...base, type: 'route_override', actor, payload: { transit: ['BA'], reason: 'secret reason', previous: ['RS'] } }).payload,
    ).toEqual({ transit: ['BA'] });
    expect(
      serializeEvent({
        ...base,
        type: 'route_checked',
        actor,
        payload: { verdict: 'DIGITAL_OK', override: { by: 'clerk-anna', reason: 'secret reason' } },
      }).payload,
    ).toEqual({ verdict: 'DIGITAL_OK' });
  });

  it('normalises a malformed actor to an empty ref and kind system', () => {
    expect(serializeEvent({ ...base, type: 'approved', actor: { ref: 5, kind: 'admin' }, payload: {} }).actor).toEqual({
      ref: '',
      kind: 'system',
    });
  });
});
