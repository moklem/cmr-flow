import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '@/lib/audit/canonical';
import { generateApiKey } from '@/lib/api/v1/keys';
import { SESSION_COOKIE, signSession } from '@/lib/auth/session';
import { hashPassword } from '@/lib/auth/scrypt';
import { loadCaptureStatus } from '@/lib/cmr/capture-status';
import { createPrismaClient } from '@/lib/db';
import { MockExtractionClient } from '@/lib/extraction/mock';
import { runExtraction } from '@/lib/extraction/pipeline';
import { getBoss } from '@/lib/jobs/boss';
import { listArrivals, revokeArrival } from '@/lib/office/arrivals';
import { POST as V1_CREATE } from '@/app/api/v1/arrivals/route';
import { POST as OFFICE_CREATE } from '@/app/api/internal/office/arrivals/route';
import { POST as OFFICE_REVOKE } from '@/app/api/internal/office/arrivals/[token]/revoke/route';
import { GET as LOOKUP } from '@/app/api/internal/arrivals/[token]/route';
import { POST as CAPTURE } from '@/app/api/internal/captures/route';
import { TEST_URL } from './helpers';

// SPEC 24.12: the individual arrival QR code (create paths, lookup, capture with an arrival token).

process.env.DATABASE_URL = TEST_URL;
process.env.APP_BASE_URL = 'http://localhost:3000';
process.env.EXTRACTION_MODE = 'mock';
process.env.MOCK_LATENCY_MS = '0';
const ORIGIN = 'http://localhost:3000';

const db = createPrismaClient(TEST_URL, 8);
const suffix = randomBytes(4).toString('hex');
const KEY_NAME = `arrivals-${suffix}`;
const CLERK = `clerk_arr_${suffix}`;
const ORDER_ID = `ARR-${suffix}-1`;
const createdTokens: string[] = [];
const client = new MockExtractionClient();

let apiKey = '';
let clerkCookie = '';
let jpeg: Uint8Array;
let ipCounter = 0;
const nextIp = () => `10.88.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

function v1(body: unknown, key: string | null = apiKey) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-forwarded-for': nextIp() };
  if (key) headers.authorization = `Bearer ${key}`;
  return V1_CREATE(new Request('http://localhost:3000/api/v1/arrivals', { method: 'POST', headers, body: JSON.stringify(body) }));
}

function office(path: string, body: unknown, opts: { cookie?: string; origin?: string | null } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const origin = opts.origin === undefined ? ORIGIN : opts.origin;
  if (origin) headers.origin = origin;
  if (opts.cookie) headers.cookie = opts.cookie;
  return new Request(`${ORIGIN}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
}

const officeCreate = (body: unknown, o: Parameters<typeof office>[2] = { cookie: clerkCookie }) =>
  OFFICE_CREATE(office('/api/internal/office/arrivals', body, o));
const officeRevoke = (token: string, o: Parameters<typeof office>[2] = { cookie: clerkCookie }) =>
  OFFICE_REVOKE(office(`/api/internal/office/arrivals/${token}/revoke`, {}, o), { params: Promise.resolve({ token }) });
const lookup = (token: string) => LOOKUP(new Request('http://localhost/x'), { params: Promise.resolve({ token }) });

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  const body = (await res.json()) as { error: { code: string } };
  expect(body.error.code).toBe(code);
}

async function makeArrival(extra: Record<string, unknown> = {}, orderId = ORDER_ID): Promise<string> {
  const res = await v1({ dsvOrderId: orderId, terminal: 'Terminal Test Nord', gate: '14', ...extra });
  expect(res.status).toBe(201);
  const { token } = (await res.json()) as { token: string };
  createdTokens.push(token);
  return token;
}

async function captureRequest(token: string, scenario?: string): Promise<Request> {
  const fd = new FormData();
  const fields: Record<string, string> = {
    captureKey: randomUUID(),
    moment: 'delivery_pod',
    actorName: 'Arrival Test Driver',
    deviceId: 'device-arrival-test',
    locale: 'en',
    qualityOverrides: '[]',
    attestation: JSON.stringify({ qualityOk: true, signed: true, moment: 'delivery_pod', at: '2026-11-10T10:00:00.000Z' }),
    // a hint from the phone must not decide the order of an arrival
    orderHint: 'SOMETHING-ELSE-999',
    ...(scenario ? { mockScenario: scenario } : {}),
  };
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append('pageSha256', sha256Hex(jpeg));
  fd.append('pages', new File([jpeg as Uint8Array<ArrayBuffer>], 'page.jpg', { type: 'image/jpeg' }));
  const r = new Response(fd);
  const buf = await r.arrayBuffer();
  return new Request('http://localhost/api/internal/captures', {
    method: 'POST',
    body: buf,
    headers: {
      'content-type': r.headers.get('content-type') ?? '',
      'content-length': String(buf.byteLength),
      'x-capture-token': token,
    },
  });
}

beforeAll(async () => {
  await getBoss();
  jpeg = new Uint8Array(await sharp({ create: { width: 320, height: 240, channels: 3, background: '#cdd' } }).jpeg().toBuffer());
  const k = generateApiKey();
  await db.apiKey.create({ data: { name: KEY_NAME, hash: k.hash, prefix: k.prefix } });
  apiKey = k.key;
  const clerk = await db.officeUser.create({
    data: { username: CLERK, passwordHash: await hashPassword('pw-clerk-arr'), role: 'clerk' },
  });
  clerkCookie = `${SESSION_COOKIE}=${await signSession({ sub: clerk.id, username: clerk.username, role: 'clerk' })}`;
  await db.order.create({
    data: {
      dsvOrderId: ORDER_ID,
      sender: { name: 'Absender Arrival GmbH', address: 'Weg 1', postcode: '10115', city: 'Berlin', countryIso2: 'DE' },
      consignee: { name: 'Empfaenger Arrival BV', address: 'Straat 2', postcode: '3011', city: 'Rotterdam', countryIso2: 'NL' },
      carrier: { name: 'Fuhrmann Arrival Kft.', address: 'Ut 3', postcode: '1011', city: 'Budapest', countryIso2: 'HU' },
      takingOverPlace: { name: 'Absender Arrival GmbH', city: 'Berlin', countryIso2: 'DE' },
      deliveryPlace: { name: 'Empfaenger Arrival BV', city: 'Rotterdam', countryIso2: 'NL' },
      plannedPickupDate: new Date(),
      goods: [{ marks: 'A', packages: 1, packing: 'pallets', nature: 'Test goods', grossWeightKg: 10 }],
    },
  });
});

afterAll(async () => {
  // Other suites count office users, API keys and orders, so leave none behind.
  await db.arrival.deleteMany({ where: { token: { in: createdTokens } } });
  await db.cmrRecord.updateMany({ where: { arrivalToken: { in: createdTokens } }, data: { orderId: null } });
  await db.order.deleteMany({ where: { dsvOrderId: ORDER_ID } });
  await db.officeUser.deleteMany({ where: { username: CLERK } });
  await db.apiKey.deleteMany({ where: { name: KEY_NAME } });
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('POST /api/v1/arrivals (gate system)', () => {
  it('creates an arrival and returns token, driver link and QR code', async () => {
    const res = await v1({ dsvOrderId: ORDER_ID, terminal: '  Terminal Test Nord ', gate: '14' });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as Record<string, unknown>;
    createdTokens.push(body.token as string);
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.url).toBe(`http://localhost:3000/a/${body.token as string}`);
    expect(body.qrPngDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(body).toMatchObject({ dsvOrderId: ORDER_ID, terminal: 'Terminal Test Nord', gate: '14', orderKnown: true });
    // No expiry in the body: the link gets the default lifetime (ARRIVAL_LINK_DAYS, default 7), never null (D-20).
    const expires = new Date(String(body.expiresAt)).getTime();
    expect(Number.isNaN(expires)).toBe(false);
    expect(expires - Date.now()).toBeGreaterThan(6.9 * 24 * 60 * 60 * 1000);
    expect(expires - Date.now()).toBeLessThan(7.1 * 24 * 60 * 60 * 1000);
    const row = await db.arrival.findUniqueOrThrow({ where: { token: body.token as string } });
    expect(row.createdBy).toBe(`api:${KEY_NAME}`);
  });

  it('works without a gate and says when the order number is unknown to CMR Flow', async () => {
    const res = await v1({ dsvOrderId: `UNKNOWN-${suffix}`, terminal: 'Hall 9' });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { token: string; gate: string | null; orderKnown: boolean };
    createdTokens.push(body.token);
    expect(body.gate).toBeNull();
    expect(body.orderKnown).toBe(false);
  });

  it('answers 401 without a key and 400 for a bad body, and 422 for an expiry in the past', async () => {
    await expectError(await v1({ dsvOrderId: ORDER_ID, terminal: 'T' }, null), 401, 'UNAUTHENTICATED');
    await expectError(await v1({ dsvOrderId: 'x', terminal: 'T' }), 400, 'VALIDATION_ERROR');
    await expectError(await v1({ dsvOrderId: ORDER_ID }), 400, 'VALIDATION_ERROR');
    await expectError(await v1({ dsvOrderId: ORDER_ID, terminal: 'T', surprise: true }), 400, 'VALIDATION_ERROR');
    await expectError(
      await v1({ dsvOrderId: ORDER_ID, terminal: 'T', expiresAt: '2020-01-01T00:00:00Z' }),
      422,
      'EXPIRY_IN_PAST',
    );
  });
});

describe('back-office creation and revoke (admin and clerk)', () => {
  it('lets a clerk create an arrival; no session is 401 and a wrong Origin is 403', async () => {
    const res = await officeCreate({ dsvOrderId: ORDER_ID, terminal: 'Terminal Office', gate: '3' });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { token: string; url: string; orderKnown: boolean };
    createdTokens.push(body.token);
    expect(body.url).toBe(`http://localhost:3000/a/${body.token}`);
    expect(body.orderKnown).toBe(true);
    expect((await db.arrival.findUniqueOrThrow({ where: { token: body.token } })).createdBy).toBe(`office:${CLERK}`);

    await expectError(await officeCreate({ dsvOrderId: ORDER_ID, terminal: 'T' }, {}), 401, 'UNAUTHENTICATED');
    await expectError(
      await officeCreate({ dsvOrderId: ORDER_ID, terminal: 'T' }, { cookie: clerkCookie, origin: 'https://evil.example' }),
      403,
      'CSRF_ORIGIN',
    );
    await expectError(await officeCreate({ dsvOrderId: ORDER_ID, terminal: '   ' }), 400, 'VALIDATION_ERROR');
  });

  it('revokes once, idempotently, never deletes, and lists the state', async () => {
    const token = await makeArrival();
    const first = await officeRevoke(token);
    expect(first.status).toBe(200);
    const at = ((await first.json()) as { revokedAt: string }).revokedAt;
    expect(((await (await officeRevoke(token)).json()) as { revokedAt: string }).revokedAt).toBe(at);
    expect(await db.arrival.count({ where: { token } })).toBe(1);
    await expectError(await officeRevoke('no-such-token'), 404, 'NOT_FOUND');
    await expectError(await officeRevoke(token, {}), 401, 'UNAUTHENTICATED');
    await expect(revokeArrival('no-such-token', db)).rejects.toMatchObject({ status: 404 });

    const listed = (await listArrivals(db)).find((a) => a.token === token);
    expect(listed).toMatchObject({ state: 'revoked', terminal: 'Terminal Test Nord', gate: '14', captureCount: 0 });
  });
});

describe('GET /api/internal/arrivals/{token} (driver page)', () => {
  it('returns terminal, gate and order for a usable token', async () => {
    const token = await makeArrival();
    const res = await lookup(token);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ dsvOrderId: ORDER_ID, terminal: 'Terminal Test Nord', gate: '14' });
  });

  it('answers unknown, revoked and expired with the same 404', async () => {
    const revoked = await makeArrival();
    await officeRevoke(revoked);
    const expired = await makeArrival();
    await db.arrival.update({ where: { token: expired }, data: { expiresAt: new Date(Date.now() - 1000) } });

    const unknown = await lookup('does-not-exist');
    await expectError(unknown.clone(), 404, 'ARRIVAL_INVALID');
    for (const token of [revoked, expired]) {
      const res = await lookup(token);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual(await unknown.clone().json());
    }
  });
});

describe('capture with an arrival token', () => {
  it('stores the arrival on the record, links the order after extraction and still waits for a clerk', async () => {
    const token = await makeArrival();
    const res = await CAPTURE(await captureRequest(token, 'pod-noref-unmatched'));
    expect(res.status).toBe(201);
    const { publicId, statusToken } = (await res.json()) as { publicId: string; statusToken: string };

    const rec = await db.cmrRecord.findUniqueOrThrow({ where: { publicId } });
    expect(rec.arrivalToken).toBe(token);
    expect(rec.captureLinkToken).toBeNull();
    expect(rec.captureMoment).toBe('DELIVERY_POD');
    const meta = rec.meta as { orderHint?: string; arrival?: Record<string, unknown> };
    // the phone's hint is ignored, the arrival decides
    expect(meta.orderHint).toBe(ORDER_ID);
    expect(meta.arrival).toEqual({ dsvOrderId: ORDER_ID, terminal: 'Terminal Test Nord', gate: '14' });
    expect(JSON.stringify(rec.meta)).not.toContain(token);

    expect((await runExtraction(rec.id, { client })).outcome).toBe('done');
    const done = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
    const order = await db.order.findUniqueOrThrow({ where: { dsvOrderId: ORDER_ID } });
    expect(done.orderId).toBe(order.id);
    expect(done.matchStatus).toBe('MATCHED');
    expect(done.flagCodes).not.toContain('ORDER_UNMATCHED');
    // never approved by the system (SPEC 24.4)
    expect(done.reviewStatus).toBe('NEEDS_REVIEW');
    expect(done.decidedBy).toBeNull();

    const matched = await db.auditEvent.findFirstOrThrow({ where: { cmrId: rec.id, type: 'matched' } });
    expect((matched.payload as { exactRef: boolean }).exactRef).toBe(false);

    // the list counts the capture, and a rejected record sends the driver back to the arrival page
    expect((await listArrivals(db)).find((a) => a.token === token)?.captureCount).toBe(1);
    const status = await loadCaptureStatus(statusToken, db);
    expect(status.rescanUrl).toBe(`/a/${token}`);
  });

  it('leaves a record UNMATCHED when the arrival order is not known to CMR Flow', async () => {
    const token = await makeArrival({}, `UNKNOWN-${suffix}`);
    const res = await CAPTURE(await captureRequest(token, 'pod-noref-unmatched'));
    expect(res.status).toBe(201);
    const { publicId } = (await res.json()) as { publicId: string };
    const rec = await db.cmrRecord.findUniqueOrThrow({ where: { publicId } });
    expect((await runExtraction(rec.id, { client })).outcome).toBe('done');
    const done = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
    expect(done.orderId).toBeNull();
    expect(done.flagCodes).toContain('ORDER_UNMATCHED');
  });

  it('refuses a revoked or expired arrival token with the capture link error, and keeps capture links working', async () => {
    const revoked = await makeArrival();
    await officeRevoke(revoked);
    await expectError(await CAPTURE(await captureRequest(revoked)), 404, 'CAPTURE_LINK_INVALID');
    const expired = await makeArrival();
    await db.arrival.update({ where: { token: expired }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expectError(await CAPTURE(await captureRequest(expired)), 404, 'CAPTURE_LINK_INVALID');
    await expectError(await CAPTURE(await captureRequest('no-such-token')), 404, 'CAPTURE_LINK_INVALID');

    // the location link (/capture-links) is untouched by the arrival work
    const link = await db.captureLink.create({ data: { token: `loc-${suffix}`, label: 'Arrival test dock' } });
    try {
      const res = await CAPTURE(await captureRequest(link.token));
      expect(res.status).toBe(201);
      const { publicId } = (await res.json()) as { publicId: string };
      const rec = await db.cmrRecord.findUniqueOrThrow({ where: { publicId } });
      expect(rec.captureLinkToken).toBe(link.token);
      expect(rec.arrivalToken).toBeNull();
    } finally {
      await db.captureLink.delete({ where: { token: link.token } });
    }
  });
});
