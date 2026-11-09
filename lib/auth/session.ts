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

// The fixed development secret is public (it is in the repo), so it may only sign and verify when
// NODE_ENV is EXACTLY 'development' (next dev) or 'test' (vitest). Any other value, including an
// unset NODE_ENV, a typo or 'staging', has no fallback: SESSION_SECRET must be set, otherwise signing
// and verifying throw / fail (WR-08). Production additionally needs 32+ characters (lib/env.ts).
const DEV_SECRET = 'dev-only-session-secret-do-not-use-in-production';

/** The secret to sign and verify with. Pure; throws when there is none and the environment is not a dev one. */
export function resolveSessionSecret(
  sessionSecret: string | undefined,
  nodeEnv: string | undefined,
  override?: string,
): string {
  const secret = override ?? sessionSecret ?? (nodeEnv === 'development' || nodeEnv === 'test' ? DEV_SECRET : undefined);
  if (!secret) {
    throw new Error("SESSION_SECRET is not set (the development fallback only applies when NODE_ENV is 'development' or 'test')");
  }
  return secret;
}

// The raw process.env.NODE_ENV is read on purpose: lib/env.ts defaults an unset NODE_ENV to 'development',
// which must not unlock the public secret.
function secretBytes(override?: string): Uint8Array {
  return new TextEncoder().encode(resolveSessionSecret(env.SESSION_SECRET, process.env.NODE_ENV, override));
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
