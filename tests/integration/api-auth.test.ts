import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { defineRoute } from '@/lib/api/define-route';
import { requireApiKey } from '@/lib/api/v1/auth';
import { generateApiKey } from '@/lib/api/v1/keys';
import { SESSION_COOKIE, signSession } from '@/lib/auth/session';
import { TEST_URL } from './helpers';

process.env.DATABASE_URL = TEST_URL;

const db = createPrismaClient(TEST_URL, 4);
const suffix = randomBytes(4).toString('hex');

// The wrapper authenticates through the shared prisma proxy (DATABASE_URL = TEST_URL above).
const ROUTE = defineRoute({ auth: 'api', csrf: true }, async ({ apiKey, user }) =>
  Response.json({ apiKey, user: user ?? null }),
);

let ipCounter = 0;
const nextIp = () => `10.77.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

function req(headers: Record<string, string> = {}, method: 'GET' | 'POST' = 'GET') {
  return new Request('http://localhost:3000/api/v1/test', { method, headers });
}

async function makeKey(name: string, revoked = false) {
  const k = generateApiKey();
  const row = await db.apiKey.create({
    data: { name: `${name}-${suffix}`, hash: k.hash, prefix: k.prefix, revokedAt: revoked ? new Date() : null },
  });
  return { ...k, id: row.id, name: row.name };
}

async function errorOf(res: Response) {
  return (await res.json()) as { error: { code: string; message: string } };
}

afterAll(async () => {
  await db.apiKey.deleteMany({ where: { name: { endsWith: `-${suffix}` } } });
  await db.$disconnect();
});

describe('Bearer API key auth (FR-API-01)', () => {
  it('passes a valid key (scheme case-insensitive) and hands the handler {id, name}', async () => {
    const k = await makeKey('valid');
    for (const scheme of ['Bearer', 'bearer', 'BEARER']) {
      const res = await ROUTE(req({ authorization: `${scheme} ${k.key}`, 'x-forwarded-for': nextIp() }));
      expect(res.status).toBe(200);
      const body = (await res.json()) as { apiKey: { id: string; name: string }; user: unknown };
      expect(body.apiKey).toEqual({ id: k.id, name: k.name });
      expect(body.user).toBeNull();
    }
  });

  it('answers 401 UNAUTHENTICATED with WWW-Authenticate for every failure cause, identically', async () => {
    const revoked = await makeKey('revoked', true);
    const cookie = `${SESSION_COOKIE}=${await signSession({ sub: 'u1', username: 'clerk', role: 'admin' })}`;
    const cases: Record<string, Record<string, string>> = {
      none: {},
      basic: { authorization: 'Basic eDp5' },
      bearerNoToken: { authorization: 'Bearer' },
      bearerEmptyToken: { authorization: 'Bearer ' },
      unknown: { authorization: `Bearer ${generateApiKey().key}` },
      revoked: { authorization: `Bearer ${revoked.key}` },
      tooLong: { authorization: `Bearer ${'a'.repeat(300)}` },
      cookieOnly: { cookie },
    };
    const bodies: unknown[] = [];
    for (const [name, headers] of Object.entries(cases)) {
      const res = await ROUTE(req({ ...headers, 'x-forwarded-for': nextIp() }));
      expect(res.status, name).toBe(401);
      expect(res.headers.get('www-authenticate'), name).toBe('Bearer');
      const body = await errorOf(res);
      expect(body.error.code, name).toBe('UNAUTHENTICATED');
      bodies.push(body);
    }
    for (const b of bodies) expect(b).toEqual(bodies[0]);
  });

  it('does not run the Origin check for api routes (POST from a foreign origin passes)', async () => {
    const k = await makeKey('csrf');
    const res = await ROUTE(
      req({ authorization: `Bearer ${k.key}`, origin: 'https://evil.example', 'x-forwarded-for': nextIp() }, 'POST'),
    );
    expect(res.status).toBe(200);
  });

  it('rate limits one key to 120 per minute with Retry-After', async () => {
    const k = await makeKey('limit');
    const ip = nextIp();
    for (let i = 0; i < 120; i++) {
      const res = await ROUTE(req({ authorization: `Bearer ${k.key}`, 'x-forwarded-for': ip }));
      expect(res.status).toBe(200);
    }
    const blocked = await ROUTE(req({ authorization: `Bearer ${k.key}`, 'x-forwarded-for': ip }));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect((await errorOf(blocked)).error.code).toBe('RATE_LIMITED');
  });

  it('limits failed authentications to 30 per minute per trusted address, and has no bucket without one', async () => {
    const ip = nextIp();
    for (let i = 0; i < 30; i++) {
      const res = await ROUTE(req({ authorization: 'Bearer nope', 'x-forwarded-for': ip }));
      expect(res.status).toBe(401);
    }
    const blocked = await ROUTE(req({ authorization: 'Bearer nope', 'x-forwarded-for': ip }));
    expect(blocked.status).toBe(429);
    expect((await errorOf(blocked)).error.code).toBe('RATE_LIMITED');
    expect(blocked.headers.get('retry-after')).not.toBeNull();
    // another address is unaffected
    const other = await ROUTE(req({ authorization: 'Bearer nope', 'x-forwarded-for': nextIp() }));
    expect(other.status).toBe(401);
    // no x-forwarded-for: never a shared bucket, so 60 failures stay 401
    for (let i = 0; i < 60; i++) {
      const res = await ROUTE(req({ authorization: 'Bearer nope' }));
      expect(res.status).toBe(401);
    }
  });

  it('writes lastUsedAt on first use and at most once a minute', async () => {
    const k = await makeKey('lastused');
    const t0 = Date.UTC(2026, 10, 10, 9, 0, 0);
    const call = (t: number) =>
      requireApiKey(req({ authorization: `Bearer ${k.key}`, 'x-forwarded-for': nextIp() }), { db, now: () => t });
    const used = async () => (await db.apiKey.findUniqueOrThrow({ where: { id: k.id } })).lastUsedAt;

    expect(await used()).toBeNull();
    await call(t0);
    expect((await used())?.getTime()).toBe(t0);
    await call(t0 + 30_000);
    expect((await used())?.getTime()).toBe(t0);
    await call(t0 + 61_000);
    expect((await used())?.getTime()).toBe(t0 + 61_000);
  });
});
