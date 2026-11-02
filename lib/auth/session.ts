import { jwtVerify, SignJWT } from 'jose';
import { env } from '@/lib/env';

/**
 * Signed office session (FR-O-01). The token is a compact JWT (HS256) in an httpOnly cookie. It is
 * stateless: a user removed from the database keeps access until the token expires (8 h). That is
 * an accepted limit for the prototype; pages and handlers re-verify the signature on every request.
 */
export const SESSION_COOKIE = 'cmr_session';
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;

export type OfficeRoleName = 'clerk' | 'admin';
export type SessionUser = { sub: string; username: string; role: OfficeRoleName };

// Local development and unit tests may run without SESSION_SECRET. Production cannot: lib/env.ts
// refuses to start there without a secret of at least 32 characters.
const DEV_SECRET = 'dev-only-session-secret-do-not-use-in-production';

function secretBytes(override?: string): Uint8Array {
  const secret = override ?? env.SESSION_SECRET ?? (env.NODE_ENV === 'production' ? undefined : DEV_SECRET);
  if (!secret) throw new Error('SESSION_SECRET is not set');
  return new TextEncoder().encode(secret);
}

export async function signSession(
  user: SessionUser,
  opts: { secret?: string; expiresIn?: string | number } = {},
): Promise<string> {
  return new SignJWT({ username: user.username, role: user.role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.sub)
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? '8h')
    .sign(secretBytes(opts.secret));
}

/** Returns the claims, or null for anything that is not a valid, unexpired HS256 token of ours. */
export async function verifySession(
  token: string | undefined | null,
  opts: { secret?: string } = {},
): Promise<SessionUser | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secretBytes(opts.secret), { algorithms: ['HS256'] });
    const { sub, username, role } = payload as { sub?: unknown; username?: unknown; role?: unknown };
    if (typeof sub !== 'string' || typeof username !== 'string') return null;
    if (role !== 'clerk' && role !== 'admin') return null;
    return { sub, username, role };
  } catch {
    return null;
  }
}

/** Does `have` satisfy `need`? An admin can do everything a clerk can. */
export function roleAllows(have: OfficeRoleName, need: OfficeRoleName): boolean {
  return have === 'admin' || have === need;
}

/** httpOnly + sameSite=lax always; secure in production (Render serves https). */
export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}

function serialize(value: string, maxAge: number): string {
  const o = sessionCookieOptions();
  const parts = [`${SESSION_COOKIE}=${value}`, `Path=${o.path}`, `Max-Age=${maxAge}`, 'HttpOnly', 'SameSite=Lax'];
  if (o.secure) parts.push('Secure');
  return parts.join('; ');
}

/** Set-Cookie header values are built by hand so handlers do not depend on next/headers. */
export const sessionSetCookie = (token: string) => serialize(token, SESSION_MAX_AGE_SECONDS);
export const sessionClearCookie = () => serialize('', 0);

/** Read one cookie from a Cookie request header. */
export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return undefined;
}
