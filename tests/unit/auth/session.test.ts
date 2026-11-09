import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { assertSameOrigin } from '@/lib/auth/csrf';
import { clearLoginAttempts, createLoginThrottle, reserveLoginAttempt } from '@/lib/auth/login-throttle';
import {
  readCookie,
  roleAllows,
  sessionClearCookie,
  sessionSetCookie,
  signSession,
  verifySession,
} from '@/lib/auth/session';
import { ApiError } from '@/lib/api/errors';

// lib/env parses lazily; the cookie helpers read NODE_ENV through it.
process.env.DATABASE_URL ??= 'postgresql://unit:unit@localhost:5432/unit';

const SECRET = 'unit-test-secret-at-least-32-characters-long';
const OTHER = 'another-unit-test-secret-also-32-characters!';
const USER = { sub: 'user_1', username: 'clerk', role: 'clerk' } as const;

describe('office session token (FR-O-01)', () => {
  it('round-trips the claims', async () => {
    const token = await signSession(USER, { secret: SECRET });
    expect(await verifySession(token, { secret: SECRET })).toEqual(USER);
  });

  it('rejects a token signed with another secret', async () => {
    const token = await signSession(USER, { secret: OTHER });
    expect(await verifySession(token, { secret: SECRET })).toBeNull();
  });

  it('rejects an expired token', async () => {
    const token = await signSession(USER, { secret: SECRET, expiresIn: Math.floor(Date.now() / 1000) - 60 });
    expect(await verifySession(token, { secret: SECRET })).toBeNull();
  });

  it('rejects alg none', async () => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const forged = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 'u', username: 'admin', role: 'admin' })}.`;
    expect(await verifySession(forged, { secret: SECRET })).toBeNull();
  });

  it('rejects a different HMAC algorithm and unknown roles', async () => {
    const hs512 = await new SignJWT({ username: 'x', role: 'clerk' })
      .setProtectedHeader({ alg: 'HS512' })
      .setSubject('u')
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(SECRET));
    expect(await verifySession(hs512, { secret: SECRET })).toBeNull();

    const badRole = await new SignJWT({ username: 'x', role: 'root' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('u')
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(SECRET));
    expect(await verifySession(badRole, { secret: SECRET })).toBeNull();
  });

  it('returns null for missing or garbage input', async () => {
    expect(await verifySession(undefined, { secret: SECRET })).toBeNull();
    expect(await verifySession('not.a.jwt', { secret: SECRET })).toBeNull();
  });

  it('an admin satisfies a clerk requirement, not the other way round', () => {
    expect(roleAllows('admin', 'clerk')).toBe(true);
    expect(roleAllows('clerk', 'clerk')).toBe(true);
    expect(roleAllows('clerk', 'admin')).toBe(false);
  });
});

describe('session cookie', () => {
  it('is httpOnly, lax and path /', () => {
    const c = sessionSetCookie('abc.def.ghi');
    expect(c).toContain('HttpOnly');
    expect(c).toContain('SameSite=Lax');
    expect(c).toContain('Path=/');
    expect(c).toContain('Max-Age=28800');
  });

  it('clear cookie expires immediately', () => {
    expect(sessionClearCookie()).toContain('Max-Age=0');
  });

  it('reads one cookie out of a Cookie header', () => {
    expect(readCookie('a=1; cmr_session=tok; b=2', 'cmr_session')).toBe('tok');
    expect(readCookie(null, 'cmr_session')).toBeUndefined();
    expect(readCookie('a=1', 'cmr_session')).toBeUndefined();
  });
});

describe('login throttle (T-01-45)', () => {
  const expectThrottled = (fn: () => void) => {
    try {
      fn();
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      expect((e as ApiError).status).toBe(429);
      expect((e as ApiError).code).toBe('LOGIN_THROTTLED');
    }
  };

  it('blocks the 6th attempt within the window and releases afterwards', () => {
    const th = createLoginThrottle(5, 10 * 60 * 1000);
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) th.reserve('1.2.3.4', t0 + i);
    expectThrottled(() => th.reserve('1.2.3.4', t0 + 1000));
    // another address is unaffected
    expect(() => th.reserve('5.6.7.8', t0 + 1000)).not.toThrow();
    // after the window the first attempts have aged out
    expect(() => th.reserve('1.2.3.4', t0 + 10 * 60 * 1000 + 10)).not.toThrow();
  });

  it('counts an attempt when it starts: parallel attempts cannot all pass', async () => {
    const th = createLoginThrottle(5, 1000);
    // Ten "requests" that each reserve synchronously and then await something slow (scrypt).
    const outcomes = await Promise.all(
      Array.from({ length: 10 }, async () => {
        try {
          th.reserve('ip', 1);
        } catch {
          return 'blocked';
        }
        await new Promise((r) => setTimeout(r, 5));
        return 'ran';
      }),
    );
    expect(outcomes.filter((o) => o === 'ran')).toHaveLength(5);
    expect(outcomes.filter((o) => o === 'blocked')).toHaveLength(5);
  });

  it('a successful login resets the counter', () => {
    const th = createLoginThrottle(2, 1000);
    th.reserve('ip', 1);
    th.reserve('ip', 2);
    th.reset('ip');
    expect(() => th.reserve('ip', 3)).not.toThrow();
  });

  it('without a client address only the username limit applies, and it is case-insensitive', () => {
    const throttles = { ip: createLoginThrottle(5), user: createLoginThrottle(3) };
    for (let i = 0; i < 3; i++) reserveLoginAttempt(undefined, i % 2 ? 'Clerk' : 'clerk', throttles, 1);
    expectThrottled(() => reserveLoginAttempt(undefined, 'CLERK ', throttles, 2));
    // another user is not affected (no shared "unknown" bucket)
    expect(() => reserveLoginAttempt(undefined, 'admin', throttles, 2)).not.toThrow();
  });

  it('the IP limit stops guessing across usernames from one address', () => {
    const throttles = { ip: createLoginThrottle(2), user: createLoginThrottle(10) };
    reserveLoginAttempt('9.9.9.9', 'a', throttles, 1);
    reserveLoginAttempt('9.9.9.9', 'b', throttles, 1);
    expectThrottled(() => reserveLoginAttempt('9.9.9.9', 'c', throttles, 1));
    clearLoginAttempts('9.9.9.9', 'a', throttles);
    expect(() => reserveLoginAttempt('9.9.9.9', 'c', throttles, 2)).not.toThrow();
  });
});

describe('CSRF origin check (T-01-48)', () => {
  const base = 'https://app.example.test';
  const req = (method: string, origin?: string) =>
    new Request(base + '/api/x', { method, headers: origin ? { origin } : {} });

  it('accepts the same origin and ignores safe methods', () => {
    expect(() => assertSameOrigin(req('POST', base), base + '/')).not.toThrow();
    expect(() => assertSameOrigin(req('GET'), base)).not.toThrow();
  });

  it('rejects a different or missing Origin on POST with 403 CSRF_ORIGIN', () => {
    for (const r of [req('POST', 'https://evil.example'), req('POST'), req('DELETE', 'http://app.example.test')]) {
      try {
        assertSameOrigin(r, base);
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(ApiError);
        expect((e as ApiError).status).toBe(403);
        expect((e as ApiError).code).toBe('CSRF_ORIGIN');
      }
    }
  });
});
