import { describe, expect, it } from 'vitest';
import { newPublicId, newToken, nowIso } from '@/lib/cmr/ids';

describe('ids', () => {
  it('newPublicId matches the receipt format and avoids ambiguous glyphs', () => {
    for (let i = 0; i < 200; i++) {
      expect(newPublicId()).toMatch(/^CMR-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    }
  });

  it('newToken is 43 base64url characters (32 bytes) and unique', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const t = newToken();
      expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
      seen.add(t);
    }
    expect(seen.size).toBe(100);
  });

  it('nowIso returns a millisecond UTC ISO string', () => {
    expect(nowIso()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
});
