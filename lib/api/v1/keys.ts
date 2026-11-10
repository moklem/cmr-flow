import { createHash, randomBytes } from 'node:crypto';

// node:crypto only: this module is shared by the seed script and the auth path.

export const API_KEY_PREFIX = 'cmr_';

/** Characters of the plaintext key that are stored next to the hash. Not a secret. */
const STORED_PREFIX_LENGTH = 8;

/**
 * Only the sha256 of an API key is stored (T-01-24). Unsalted sha256 is right for a 256-bit random
 * secret: there is nothing to brute-force and no need for a slow KDF (A10).
 */
export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** The non-secret prefix kept for the admin list: the first 8 characters of the plaintext key. */
export function keyPrefix(key: string): string {
  return key.slice(0, STORED_PREFIX_LENGTH);
}

/** `cmr_` plus 32 random bytes as base64url (43 characters). The plaintext is shown once. */
export function generateApiKey(): { key: string; prefix: string; hash: string } {
  const key = `${API_KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
  return { key, prefix: keyPrefix(key), hash: hashApiKey(key) };
}
