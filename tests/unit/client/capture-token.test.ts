import { describe, expect, it } from 'vitest';
import { tokenFromPathname } from '@/lib/client/capture-token';

// NFR-03, D-20: the shell takes its token from the browser location, so a cached shell of one token
// can never upload with another.
describe('tokenFromPathname', () => {
  it('reads the token of /s/ and /a/ paths', () => {
    expect(tokenFromPathname('/s/abc123')).toBe('abc123');
    expect(tokenFromPathname('/a/XyZ_-09')).toBe('XyZ_-09');
  });

  it('ignores a trailing slash and a query string', () => {
    expect(tokenFromPathname('/s/abc123/')).toBe('abc123');
    expect(tokenFromPathname('/s/abc123?order=100001&moment=delivery_pod')).toBe('abc123');
    expect(tokenFromPathname('/a/abc123#top')).toBe('abc123');
  });

  it('returns undefined for other paths', () => {
    expect(tokenFromPathname('/')).toBeUndefined();
    expect(tokenFromPathname('/s/')).toBeUndefined();
    expect(tokenFromPathname('/s')).toBeUndefined();
    expect(tokenFromPathname('/status/abc123')).toBeUndefined();
    expect(tokenFromPathname('/v/abc123')).toBeUndefined();
    expect(tokenFromPathname('/api/internal/captures')).toBeUndefined();
    expect(tokenFromPathname('/s/abc/def')).toBeUndefined();
  });

  it('never returns the shared cache key placeholder as a real token path of another prefix', () => {
    expect(tokenFromPathname('/x/abc123')).toBeUndefined();
  });

  it('decodes percent escapes and rejects malformed ones', () => {
    expect(tokenFromPathname('/s/a%20b')).toBe('a b');
    expect(tokenFromPathname('/s/%E0%A4%A')).toBeUndefined();
  });
});
