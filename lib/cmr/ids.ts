import { AsyncLocalStorage } from 'node:async_hooks';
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

/**
 * Seed-only clock (pitch archive, SPEC 24.17): inside `withSeedClock` every nowIso() of the same async
 * flow returns the given instant instead of the wall clock, so pre-built demo records carry the dates
 * of their invented history. Request handlers and workers never run inside it.
 */
const seedClock = new AsyncLocalStorage<{ at: () => Date }>();

export function withSeedClock<T>(at: () => Date, fn: () => Promise<T>): Promise<T> {
  return seedClock.run({ at }, fn);
}

/** Millisecond-precision UTC ISO string; the exact value that is hashed and stored (D-13). */
export function nowIso(): string {
  return (seedClock.getStore()?.at() ?? new Date()).toISOString();
}
