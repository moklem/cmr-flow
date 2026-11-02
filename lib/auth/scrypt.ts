import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// Office passwords (FR-O-01): scrypt with a 16-byte random salt, stored as
// `scrypt$<N>$<saltB64>$<hashB64>`. The parameters are in the string, so they can be raised later
// without invalidating stored hashes. Plaintext passwords exist only in env and are never logged.

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;
const SALT_BYTES = 16;

function derive(password: string, salt: Buffer, n: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEYLEN, { N: n, r: R, p: P }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt, N);
  return `scrypt$${N}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  if (!Number.isInteger(n) || n < 2 || n > 1 << 20) return false;
  const salt = Buffer.from(parts[2] ?? '', 'base64');
  const expected = Buffer.from(parts[3] ?? '', 'base64');
  if (salt.length === 0 || expected.length !== KEYLEN) return false;
  const actual = await derive(password, salt, n);
  return timingSafeEqual(actual, expected);
}
