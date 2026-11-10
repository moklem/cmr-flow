import 'dotenv/config';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineRoute } from '@/lib/api/define-route';
import { hashApiKey } from '@/lib/api/v1/keys';
import { createApiKey, listApiKeys, MAX_ACTIVE_API_KEYS, revokeApiKey } from '@/lib/api/v1/key-admin';
import { SESSION_COOKIE, signSession } from '@/lib/auth/session';
import { hashPassword } from '@/lib/auth/scrypt';
import { createPrismaClient } from '@/lib/db';
import { dispatchDelivery } from '@/lib/webhooks/dispatch';
import { listDeliveries, redactTarget } from '@/lib/webhooks/log';
import { MAX_ATTEMPTS } from '@/lib/webhooks/schedule';
import { POST as CREATE_KEY } from '@/app/api/internal/office/api-keys/route';
import { POST as REVOKE_KEY } from '@/app/api/internal/office/api-keys/[id]/revoke/route';
import { POST as CREATE_HOOK } from '@/app/api/internal/office/webhooks/route';
import { DELETE as DELETE_HOOK } from '@/app/api/internal/office/webhooks/[id]/route';
import { TEST_URL } from './helpers';

// FR-API-01 / FR-API-03 / D-10: admin-only key and webhook management plus the delivery log.
// Webhook subscriptions here use the reserved events (cmr.issued), which never fire, so other
// integration files do not see extra outbox rows.

process.env.DATABASE_URL = TEST_URL;
process.env.APP_BASE_URL = 'http://localhost:3000';
const ORIGIN = 'http://localhost:3000';

const db = createPrismaClient(TEST_URL, 6);
const suffix = randomBytes(4).toString('hex');
const CLERK = `clerk_oi_${suffix}`;
const ADMIN = `admin_oi_${suffix}`;
const KEY_PREFIX = `oi-${suffix}`;
const subIds: string[] = [];
const deliveryIds: string[] = [];
const keyIdsBefore = new Set<string>();

let clerkCookie = '';
let adminCookie = '';
let server: http.Server;
let port = 0;
let receiverStatus = 500;

// A route that authenticates with a Bearer key, to prove a created key works and a revoked one stops.
const KEY_ROUTE = defineRoute({ auth: 'api' }, async ({ apiKey }) => Response.json({ apiKey }));
let ipCounter = 0;
const keyRequest = (key: string) =>
  KEY_ROUTE(
    new Request('http://localhost:3000/api/v1/test', {
      headers: { authorization: `Bearer ${key}`, 'x-forwarded-for': `10.88.0.${++ipCounter % 250}` },
    }),
  );

type PostOpts = { cookie?: string; origin?: string | null; method?: 'POST' | 'DELETE' };
function req(path: string, body: unknown, opts: PostOpts = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const origin = opts.origin === undefined ? ORIGIN : opts.origin;
  if (origin) headers.origin = origin;
  if (opts.cookie) headers.cookie = opts.cookie;
  const method = opts.method ?? 'POST';
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: method === 'DELETE' ? undefined : JSON.stringify(body),
  });
}

const createKey = (body: unknown, o: PostOpts = { cookie: adminCookie }) =>
  CREATE_KEY(req('/api/internal/office/api-keys', body, o));
const revokeKey = (id: string, o: PostOpts = { cookie: adminCookie }) =>
  REVOKE_KEY(req(`/api/internal/office/api-keys/${id}/revoke`, {}, o), { params: Promise.resolve({ id }) });
const createHook = (body: unknown, o: PostOpts = { cookie: adminCookie }) =>
  CREATE_HOOK(req('/api/internal/office/webhooks', body, o));
const deleteHook = (id: string, o: PostOpts = { cookie: adminCookie }) =>
  DELETE_HOOK(req(`/api/internal/office/webhooks/${id}`, undefined, { ...o, method: 'DELETE' }), {
    params: Promise.resolve({ id }),
  });

async function expectError(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  const body = (await res.json()) as { error: { code: string } };
  expect(body.error.code).toBe(code);
}

async function makeSub(url: string) {
  const s = await db.webhookSubscription.create({
    data: { url, events: ['cmr.issued'], secret: 'whsec_office_integrations_test' },
    select: { id: true },
  });
  subIds.push(s.id);
  return s.id;
}

async function makeDelivery(subscriptionId: string, cmrId: string | null = null) {
  const body = JSON.stringify({ id: `evt_${randomBytes(6).toString('hex')}`, type: 'cmr.issued', data: {} });
  const d = await db.webhookDelivery.create({
    data: { subscriptionId, event: 'cmr.issued', cmrId, payload: {}, body, nextAttemptAt: new Date(), attempts: 0 },
    select: { id: true },
  });
  deliveryIds.push(d.id);
  return d.id;
}

beforeAll(async () => {
  for (const k of await db.apiKey.findMany({ select: { id: true } })) keyIdsBefore.add(k.id);
  server = http.createServer((_req, res) => {
    res.statusCode = receiverStatus;
    res.end('x');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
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
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  await db.officeUser.deleteMany({ where: { username: { in: [CLERK, ADMIN] } } });
  await db.webhookAttempt.deleteMany({ where: { deliveryId: { in: deliveryIds } } });
  await db.webhookDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
  await db.webhookSubscription.deleteMany({ where: { id: { in: subIds } } });
  // Other suites count API keys (seed.test), so remove every key created here.
  await db.apiKey.deleteMany({ where: { id: { notIn: [...keyIdsBefore] } } });
  await db.$disconnect();
});

describe('API key administration (D-10, T-02-70)', () => {
  it('creates a key, shows the plaintext once and stores only hash and prefix', async () => {
    const res = await createKey({ name: `  ${KEY_PREFIX} first  ` });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { id: string; name: string; prefix: string; key: string };
    expect(body.name).toBe(`${KEY_PREFIX} first`);
    expect(body.key).toMatch(/^cmr_[A-Za-z0-9_-]{43}$/);
    expect(body.prefix).toBe(body.key.slice(0, 8));

    const row = await db.apiKey.findUniqueOrThrow({ where: { id: body.id } });
    expect(row.hash).toBe(hashApiKey(body.key));
    expect(row.prefix).toBe(body.prefix);
    expect(JSON.stringify(row)).not.toContain(body.key);
    expect(row.revokedAt).toBeNull();

    const list = await listApiKeys(db);
    const listed = list.find((k) => k.id === body.id)!;
    expect(listed).toMatchObject({ name: body.name, prefix: body.prefix, lastUsedAt: null, revokedAt: null });
    expect(JSON.stringify(list)).not.toContain(body.key);
    expect(JSON.stringify(list)).not.toContain(row.hash);
    expect(Object.keys(listed).sort()).toEqual(['createdAt', 'id', 'lastUsedAt', 'name', 'prefix', 'revokedAt']);
  });

  it('refuses a bad name (400 at the route, 422 in the service)', async () => {
    await expectError(await createKey({ name: '   ' }), 400, 'VALIDATION_ERROR');
    await expectError(await createKey({ name: 'a'.repeat(61) }), 400, 'VALIDATION_ERROR');
    await expect(createApiKey({ name: '' }, db)).rejects.toMatchObject({ status: 422 });
    await expect(createApiKey({ name: 'a'.repeat(61) }, db)).rejects.toMatchObject({ status: 422 });
  });

  it('lets the created key authenticate and stops it at once after revoke (idempotently)', async () => {
    const created = (await (await createKey({ name: `${KEY_PREFIX} auth` })).json()) as { id: string; key: string };
    const ok = await keyRequest(created.key);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { apiKey: { id: string } }).apiKey.id).toBe(created.id);

    const first = await revokeKey(created.id);
    expect(first.status).toBe(200);
    const firstAt = ((await first.json()) as { revokedAt: string }).revokedAt;
    const second = await revokeKey(created.id);
    expect(((await second.json()) as { revokedAt: string }).revokedAt).toBe(firstAt);

    const refused = await keyRequest(created.key);
    await expectError(refused, 401, 'UNAUTHENTICATED');
    const row = await db.apiKey.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.revokedAt?.toISOString()).toBe(firstAt);
    expect((await listApiKeys(db)).find((k) => k.id === created.id)?.revokedAt).toBe(firstAt);
    await expectError(await revokeKey('no-such-key'), 404, 'NOT_FOUND');
    await expect(revokeApiKey('no-such-key', db)).rejects.toMatchObject({ status: 404 });
  });

  it('caps the number of active keys at 20 and counts revoked keys out', async () => {
    const created: string[] = [];
    let refused: unknown = null;
    for (let i = 0; i < MAX_ACTIVE_API_KEYS + 1 && !refused; i++) {
      const res = await createKey({ name: `${KEY_PREFIX} cap ${i}` });
      if (res.status === 201) created.push(((await res.json()) as { id: string }).id);
      else refused = await res.json();
    }
    expect(refused).toMatchObject({ error: { code: 'LIMIT_REACHED' } });
    const active = await db.apiKey.count({ where: { revokedAt: null } });
    expect(active).toBe(MAX_ACTIVE_API_KEYS);
    // revoking one frees a slot
    await revokeKey(created[0]!);
    const extra = await createKey({ name: `${KEY_PREFIX} after cap` });
    expect(extra.status).toBe(201);
    // free the slots again so the other tests (and other files) can create keys
    await db.apiKey.updateMany({ where: { id: { notIn: [...keyIdsBefore] } }, data: { revokedAt: new Date() } });
    expect(await db.apiKey.count({ where: { revokedAt: null } })).toBeLessThan(MAX_ACTIVE_API_KEYS);
  });
});

describe('webhook subscriptions through the admin routes (D-10, D-12)', () => {
  it('creates a subscription with the secret once, lists it without the secret and soft deletes it', async () => {
    const res = await createHook({ url: 'https://hooks.example.invalid/cmr?token=abc', events: ['cmr.issued'] });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { id: string; secret: string; url: string };
    subIds.push(body.id);
    expect(body.secret).toMatch(/^whsec_/);
    const row = await db.webhookSubscription.findUniqueOrThrow({ where: { id: body.id } });
    expect(row.secret).toBe(body.secret);

    const del = await deleteHook(body.id);
    expect(del.status).toBe(200);
    const after = await db.webhookSubscription.findUniqueOrThrow({ where: { id: body.id } });
    expect(after.active).toBe(false);
    expect(after.deletedAt).not.toBeNull();
    await expectError(await deleteHook(body.id), 404, 'NOT_FOUND');
  });

  it('surfaces a refused URL as 422 URL_NOT_ALLOWED with the reason', async () => {
    // NODE_ENV is "test" here, so loopback is allowed; a private address is not (production also refuses loopback)
    const res = await createHook({ url: 'https://10.0.0.5/hook', events: ['cmr.issued'] });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('URL_NOT_ALLOWED');
    expect(body.error.message.length).toBeGreaterThan(5);
    await expectError(await createHook({ url: 'not a url', events: ['cmr.issued'] }), 400, 'VALIDATION_ERROR');
  });
});

describe('admin-only guard on all four routes (T-02-69, T-02-72)', () => {
  it('answers a clerk 403, no session 401 and a wrong Origin 403 CSRF_ORIGIN', async () => {
    const before = {
      keys: await db.apiKey.count(),
      subs: await db.webhookSubscription.count(),
    };
    const target = await createApiKey({ name: `${KEY_PREFIX} guard` }, db);
    const hookId = await makeSub('https://hooks.example.invalid/guard');

    const calls: Record<string, (o: PostOpts) => Promise<Response>> = {
      createKey: (o) => createKey({ name: 'clerk key' }, o),
      revokeKey: (o) => revokeKey(target.id, o),
      createHook: (o) => createHook({ url: 'https://hooks.example.invalid/x', events: ['cmr.issued'] }, o),
      deleteHook: (o) => deleteHook(hookId, o),
    };
    for (const [name, call] of Object.entries(calls)) {
      const clerk = await call({ cookie: clerkCookie });
      expect(clerk.status, `${name} clerk`).toBe(403);
      expect(((await clerk.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN');
      expect((await call({})).status, `${name} no session`).toBe(401);
      const wrongOrigin = await call({ cookie: adminCookie, origin: 'https://evil.example' });
      expect(wrongOrigin.status, `${name} origin`).toBe(403);
      expect(((await wrongOrigin.json()) as { error: { code: string } }).error.code).toBe('CSRF_ORIGIN');
    }
    // nothing changed: the only new key is the one made directly above, the hook is still active
    expect(await db.apiKey.count()).toBe(before.keys + 1);
    expect(await db.webhookSubscription.count()).toBe(before.subs + 1);
    expect((await db.apiKey.findUniqueOrThrow({ where: { id: target.id } })).revokedAt).toBeNull();
    expect((await db.webhookSubscription.findUniqueOrThrow({ where: { id: hookId } })).active).toBe(true);
  });
});

describe('listDeliveries (ROADMAP criterion 5, T-02-73)', () => {
  it('shows every attempt in order, the derived status and no query string or secret', async () => {
    const subId = await makeSub(`http://127.0.0.1:${port}/hook?token=s3cret#frag`);
    const cmr = await db.cmrRecord.findFirst({ select: { id: true, publicId: true } });
    const delId = await makeDelivery(subId, cmr?.id ?? null);

    // attempt 1 fails with 500, attempt 2 is delivered
    const enqueue = vi.fn(async () => {});
    receiverStatus = 500;
    expect(await dispatchDelivery(delId, 1, { db, enqueue })).toBe('retry');
    receiverStatus = 200;
    expect(await dispatchDelivery(delId, 2, { db, enqueue })).toBe('delivered');
    // a second delivery stays pending after one failure
    const pendingId = await makeDelivery(subId);
    receiverStatus = 503;
    expect(await dispatchDelivery(pendingId, 1, { db, enqueue })).toBe('retry');

    const log = await listDeliveries({ limit: 200 }, db);
    const done = log.find((d) => d.id === delId)!;
    expect(done.status).toBe('delivered');
    expect(done.attempts).toBe(2);
    expect(done.maxAttempts).toBe(MAX_ATTEMPTS);
    expect(done.nextAttemptAt).toBeNull();
    expect(done.attemptLog.map((a) => [a.attemptNo, a.status])).toEqual([
      [1, 500],
      [2, 200],
    ]);
    expect(done.attemptLog[0]!.error).toMatch(/HTTP 500/);
    expect(done.attemptLog[1]!.durationMs).toBeGreaterThanOrEqual(0);
    expect(done.publicId).toBe(cmr?.publicId ?? null);
    expect(done.target).toBe(`127.0.0.1:${port}/hook`);

    const pending = log.find((d) => d.id === pendingId)!;
    expect(pending.status).toBe('pending');
    expect(pending.nextAttemptAt).not.toBeNull();
    expect(pending.publicId).toBeNull();

    const text = JSON.stringify(log.filter((d) => d.id === delId || d.id === pendingId));
    expect(text).not.toContain('s3cret');
    expect(text).not.toContain('whsec_');
    expect(text).not.toContain('token=');

    // failed state
    const failedId = await makeDelivery(subId);
    await db.webhookDelivery.update({ where: { id: failedId }, data: { failedAt: new Date(), attempts: MAX_ATTEMPTS } });
    const again = await listDeliveries({}, db);
    expect(again.find((d) => d.id === failedId)?.status).toBe('failed');
    expect(again.find((d) => d.id === failedId)?.nextAttemptAt).toBeNull();
  });

  it('returns the newest first and clamps the limit', async () => {
    const subId = await makeSub('https://hooks.example.invalid/order');
    const a = await makeDelivery(subId);
    await new Promise((r) => setTimeout(r, 15));
    const b = await makeDelivery(subId);
    const rows = await listDeliveries({ limit: 200 }, db);
    expect(rows.findIndex((d) => d.id === b)).toBeLessThan(rows.findIndex((d) => d.id === a));
    expect((await listDeliveries({ limit: 1 }, db)).length).toBe(1);
    expect((await listDeliveries({ limit: 0 }, db)).length).toBe(1);
    expect((await listDeliveries({ limit: 100000 }, db)).length).toBeLessThanOrEqual(200);
  });

  it('reduces a URL to host and path', () => {
    expect(redactTarget('https://user:pw@hooks.example.com:8443/a/b?token=x#y')).toBe('hooks.example.com:8443/a/b');
    expect(redactTarget('not a url')).toBe('');
  });
});
