import { randomBytes, randomInt } from 'node:crypto';

// Crockford base32 without I, L, O, U: no look-alike glyphs on a receipt read out over the phone.
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function chunk(n: number): string {
  let out = '';
  for (let i = 0; i < n; i++) out += CROCKFORD[randomInt(CROCKFORD.length)];
  return out;
}

/** 32 random bytes as base64url (43 characters). Capability tokens: unguessable, never derived. */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Receipt number CMR-XXXX-XXXX. A receipt only, it never grants access. */
export function newPublicId(): string {
  return `CMR-${chunk(4)}-${chunk(4)}`;
}

/** Millisecond-precision UTC ISO string; the exact value that is hashed and stored (D-13). */
export function nowIso(): string {
  return new Date().toISOString();
}
