import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '@/lib/audit/canonical';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { signSession, SESSION_COOKIE } from '@/lib/auth/session';
import { hashPassword } from '@/lib/auth/scrypt';
import { listCaptureLinks, revokeCaptureLink } from '@/lib/office/capture-links';
import { runSeed } from '@/prisma/seed';
import { POST as CREATE } from '@/app/api/internal/office/capture-links/route';
import { POST as REVOKE } from '@/app/api/internal/office/capture-links/[token]/revoke/route';
import { POST as CAPTURE } from '@/app/api/internal/captures/route';
import { GET as GET_LINK } from '@/app/api/internal/capture-links/[token]/route';
import { TEST_URL } from './helpers';

process.env.DATABASE_URL = TEST_URL;
process.env.APP_BASE_URL = 'http://localhost:3000';
const ORIGIN = 'http://localhost:3000';

const db = createPrismaClient(TEST_URL, 6);
const suffix = randomBytes(4).toString('hex');
const CLERK = `clerk_cl_${suffix}`;
const ADMIN = `admin_cl_${suffix}`;
const createdTokens: string[] = [];
// The seed test expects a fresh seed (it asserts `created: true`), so whatever my seed run adds is removed again.
const seedBefore = { link: false, orders: 0, key: false };

let clerkCookie = '';
let adminCookie = '';
let jpeg: Uint8Array;

function post(path: string, body: unknown, opts: { cookie?: string; origin?: string | null } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const origin = opts.origin === undefined ? ORIGIN : opts.origin;
  if (origin) headers.origin = origin;
  if (opts.cookie) headers.cookie = opts.cookie;
  return new Request(`${ORIGIN}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
}

const create = (body: unknown, o: Parameters<typeof post>[2] = { cookie: adminCookie }) =>
  CREATE(post('/api/internal/office/capture-links', body, o));
const revoke = (token: string, o: Parameters<typeof post>[2] = { cookie: adminCookie }) =>
  REVOKE(post(`/api/internal/office/capture-links/${token}/revoke`, {}, o), { params: Promise.resolve({ token }) });
const lookup = (token: string) =>
  GET_LINK(new Request('http://localhost/x'), { params: Promise.resolve({ token }) });

async function makeLink(label: string): Promise<string> {
  const res = await create({ label });
  expect(res.status).toBe(201);
  const { token } = (await res.json()) as { token: string };
  createdTokens.push(token);
  return token;
}

async function captureRequest(token: string): Promise<Request> {
  const fd = new FormData();
  const fields: Record<string, string> = {
    captureKey: randomUUID(),
    moment: 'delivery_pod',
    actorName: 'Link Test Driver',
    deviceId: 'device-link-test',
    locale: 'en',
    qualityOverrides: '[]',
    attestation: JSON.stringify({ qualityOk: true, signed: true, moment: 'delivery_pod', at: '2026-11-04T10:00:00.000Z' }),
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

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  const body = (await res.json()) as { error: { code: string } };
  expect(body.error.code).toBe(code);
}

beforeAll(async () => {
  await getBoss();
  jpeg = new Uint8Array(
    await sharp({ create: { width: 320, height: 240, channels: 3, background: '#ccd' } }).jpeg().toBuffer(),
  );
  const clerk = await db.officeUser.create({
    data: { username: CLERK, passwordHash: await hashPassword('pw-clerk-test'), role: 'clerk' },
  });
  const admin = await db.officeUser.create({
    data: { username: ADMIN, passwordHash: await hashPassword('pw-admin-test'), role: 'admin' },
  });
  clerkCookie = `${SESSION_COOKIE}=${await signSession({ sub: clerk.id, username: clerk.username, role: 'clerk' })}`;
  adminCookie = `${SESSION_COOKIE}=${await signSession({ sub: admin.id, username: admin.username, role: 'admin' })}`;
});

afterAll(async () => {
  // Other suites count office users and links (seed.test), so leave none behind.
  await db.officeUser.deleteMany({ where: { username: { in: [CLERK, ADMIN] } } });
  // Records keep a plain-text captureLinkToken (no foreign key), so deleting the links is safe.
  await db.captureLink.deleteMany({ where: { token: { in: createdTokens } } });
  if (!seedBefore.link) await db.captureLink.deleteMany({ where: { label: 'Demo dock' } });
  if (seedBefore.orders === 0) await db.order.deleteMany({ where: { dsvOrderId: { startsWith: 'DSV-RD-2026-1000' }, cmrs: { none: {} } } });
  if (!seedBefore.key) await db.apiKey.deleteMany({ where: { name: 'demo' } });
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('capture links (FR-O-05, D-15, D-20)', () => {
  it('lets an admin create a link and returns token, label and url', async () => {
    const res = await create({ label: '  Dock 3 North  ', orderHint: 'DSV-RD-2026-100001' });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { token: string; label: string; url: string };
    createdTokens.push(body.token);
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.label).toBe('Dock 3 North');
    expect(body.url).toBe(`http://localhost:3000/s/${body.token}`);
    const row = await db.captureLink.findUniqueOrThrow({ where: { token: body.token } });
    expect(row.orderHint).toBe('DSV-RD-2026-100001');
    expect(row.revokedAt).toBeNull();
    // Never unlimited (D-20): CAPTURE_LINK_DAYS, default 90.
    expect(row.expiresAt).not.toBeNull();
    const days = (row.expiresAt!.getTime() - Date.now()) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThan(90.1);
  });

  it('honours an explicit expiresInDays from 1 to 365 and refuses values outside it', async () => {
    const res = await create({ label: 'Dock short', expiresInDays: 3 });
    expect(res.status).toBe(201);
    const { token } = (await res.json()) as { token: string };
    createdTokens.push(token);
    const row = await db.captureLink.findUniqueOrThrow({ where: { token } });
    const days = (row.expiresAt!.getTime() - Date.now()) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(2.9);
    expect(days).toBeLessThan(3.1);
    await expectError(await create({ label: 'Dock bad', expiresInDays: 0 }), 400, 'VALIDATION_ERROR');
    await expectError(await create({ label: 'Dock bad', expiresInDays: 366 }), 400, 'VALIDATION_ERROR');
    await expectError(await create({ label: 'Dock bad', expiresInDays: 1.5 }), 400, 'VALIDATION_ERROR');
  });

  it('refuses a clerk with 403, no session with 401, a wrong Origin with 403 and an empty label with 400', async () => {
    await expectError(await create({ label: 'x' }, { cookie: clerkCookie }), 403, 'FORBIDDEN');
    await expectError(await create({ label: 'x' }, {}), 401, 'UNAUTHENTICATED');
    await expectError(await create({ label: 'x' }, { cookie: adminCookie, origin: 'https://evil.example' }), 403, 'CSRF_ORIGIN');
    await expectError(await create({ label: '   ' }), 400, 'VALIDATION_ERROR');
    await expectError(await create({ label: 'a'.repeat(81) }), 400, 'VALIDATION_ERROR');
    expect(await db.captureLink.count({ where: { label: 'x' } })).toBe(0);
  });

  it('refuses a clerk on revoke and leaves the link usable', async () => {
    const token = await makeLink('Clerk cannot revoke');
    await expectError(await revoke(token, { cookie: clerkCookie }), 403, 'FORBIDDEN');
    await expectError(await revoke(token, {}), 401, 'UNAUTHENTICATED');
    expect((await db.captureLink.findUniqueOrThrow({ where: { token } })).revokedAt).toBeNull();
    expect((await lookup(token)).status).toBe(200);
  });

  it('revokes once, idempotently, and never deletes the row', async () => {
    const token = await makeLink('Dock to revoke');
    const first = await revoke(token);
    expect(first.status).toBe(200);
    const firstAt = ((await first.json()) as { revokedAt: string }).revokedAt;
    const second = await revoke(token);
    expect(second.status).toBe(200);
    expect(((await second.json()) as { revokedAt: string }).revokedAt).toBe(firstAt);
    const row = await db.captureLink.findUniqueOrThrow({ where: { token } });
    expect(row.label).toBe('Dock to revoke');
    expect(row.revokedAt?.toISOString()).toBe(firstAt);
    await expectError(await revoke('no-such-token'), 404, 'NOT_FOUND');
    await expect(revokeCaptureLink('no-such-token', db)).rejects.toMatchObject({ status: 404 });
  });

  it('refuses a revoked link on the lookup and on the upload with the same 404 as an unknown one', async () => {
    const token = await makeLink('Dock revoked then used');
    expect((await lookup(token)).status).toBe(200);
    await revoke(token);

    await expectError(await lookup(token), 404, 'CAPTURE_LINK_INVALID');
    const unknown = await lookup('does-not-exist');
    const revoked = await lookup(token);
    expect(revoked.status).toBe(unknown.status);
    expect(await revoked.json()).toEqual(await unknown.json());

    const before = await db.cmrRecord.count({ where: { captureLinkToken: token } });
    await expectError(await CAPTURE(await captureRequest(token)), 404, 'CAPTURE_LINK_INVALID');
    expect(await db.cmrRecord.count({ where: { captureLinkToken: token } })).toBe(before);
  });

  it('refuses a revoked link before the upload body is read', async () => {
    const token = await makeLink('Dock revoked, streamed body');
    await revoke(token);
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024));
        if (pulled >= 3) controller.close();
      },
    });
    const req = new Request('http://localhost/api/internal/captures', {
      method: 'POST',
      body: stream,
      // @ts-expect-error duplex is required for streaming bodies in Node
      duplex: 'half',
      headers: { 'content-type': 'multipart/form-data; boundary=x', 'content-length': '1000', 'x-capture-token': token },
    });
    await expectError(await CAPTURE(req), 404, 'CAPTURE_LINK_INVALID');
    expect(pulled).toBeLessThanOrEqual(1);
  });

  it('keeps an active link working and stores the link token on the record', async () => {
    const token = await makeLink('Dock active');
    const res = await CAPTURE(await captureRequest(token));
    expect(res.status).toBe(201);
    const { publicId } = (await res.json()) as { publicId: string };
    const rec = await db.cmrRecord.findUniqueOrThrow({ where: { publicId } });
    expect(rec.captureLinkToken).toBe(token);
    const link = (await listCaptureLinks(db)).find((l) => l.token === token);
    expect(link).toMatchObject({ label: 'Dock active', state: 'active', captureCount: 1 });
    // After a revoke the record still shows where it came from.
    await revoke(token);
    const after = (await listCaptureLinks(db)).find((l) => l.token === token);
    expect(after).toMatchObject({ label: 'Dock active', state: 'revoked', captureCount: 1 });
    expect((await db.cmrRecord.findUniqueOrThrow({ where: { publicId } })).captureLinkToken).toBe(token);
  });

  it('derives the expired state in the list', async () => {
    const token = await makeLink('Dock expired');
    await db.captureLink.update({ where: { token }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await listCaptureLinks(db)).find((l) => l.token === token)?.state).toBe('expired');
  });

  it('the seed makes a revoked or expired Demo dock usable again without a second link', async () => {
    const env = { APP_BASE_URL: 'https://cmr.example.test', BACKOFFICE_USERS: '' };
    seedBefore.link = (await db.captureLink.count({ where: { label: 'Demo dock' } })) > 0;
    seedBefore.orders = await db.order.count({ where: { dsvOrderId: { startsWith: 'DSV-RD-2026-1000' } } });
    seedBefore.key = (await db.apiKey.count({ where: { name: 'demo' } })) > 0;
    const first = await runSeed(db, env, { now: new Date('2026-11-10T08:00:00Z') });
    const token = first.captureLink.token;
    await db.captureLink.update({ where: { token }, data: { revokedAt: new Date(), expiresAt: new Date(Date.now() - 1000) } });
    await expectError(await lookup(token), 404, 'CAPTURE_LINK_INVALID');

    const second = await runSeed(db, env, { now: new Date('2026-11-10T08:00:00Z') });
    expect(second.captureLink.token).toBe(token);
    expect(second.captureLink.created).toBe(false);
    const row = await db.captureLink.findUniqueOrThrow({ where: { token } });
    expect(row.revokedAt).toBeNull();
    // Renewed to now plus CAPTURE_LINK_DAYS (90) on every seed, never null (D-20).
    expect(row.expiresAt?.toISOString()).toBe(new Date('2027-02-08T08:00:00Z').toISOString());
    // A later seed run moves the expiry forward again; it never duplicates the link.
    await runSeed(db, env, { now: new Date('2026-12-01T08:00:00Z') });
    const renewed = await db.captureLink.findUniqueOrThrow({ where: { token } });
    expect(renewed.expiresAt?.toISOString()).toBe(new Date('2027-03-01T08:00:00Z').toISOString());
    expect(await db.captureLink.count({ where: { label: 'Demo dock' } })).toBe(1);
    expect((await lookup(token)).status).toBe(200);
  });
});
