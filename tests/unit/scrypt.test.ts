import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '@/lib/auth/scrypt';

describe('scrypt password hashing', () => {
  it('produces scrypt$16384$salt$hash, salts differ, and verifies', async () => {
    const a = await hashPassword('correct horse');
    const b = await hashPassword('correct horse');
    expect(a).toMatch(/^scrypt\$16384\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword('correct horse', a)).toBe(true);
    expect(await verifyPassword('Correct horse', a)).toBe(false);
  });

  it('rejects malformed stored values without throwing', async () => {
    for (const bad of ['', 'plain', 'scrypt$x$y$z', 'bcrypt$16384$a$b', 'scrypt$16384$$']) {
      expect(await verifyPassword('x', bad)).toBe(false);
    }
  });
});
