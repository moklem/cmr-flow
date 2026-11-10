import { describe, expect, it } from 'vitest';
import { API_KEY_PREFIX, generateApiKey, hashApiKey, keyPrefix } from '@/lib/api/v1/keys';

describe('API keys', () => {
  it('generates cmr_ plus 43 base64url characters with a prefix and a sha256 hash', () => {
    const { key, prefix, hash } = generateApiKey();
    expect(key).toMatch(/^cmr_[A-Za-z0-9_-]{43}$/);
    expect(key.startsWith(API_KEY_PREFIX)).toBe(true);
    expect(prefix).toBe(key.slice(0, 8));
    expect(prefix).toBe(keyPrefix(key));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashApiKey(key));
  });

  it('generates different keys on every call', () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(a.key).not.toBe(b.key);
    expect(a.hash).not.toBe(b.hash);
  });

  it('hashes stably and does not contain the key', () => {
    expect(hashApiKey('cmr_example')).toBe(hashApiKey('cmr_example'));
    expect(hashApiKey('cmr_example')).not.toContain('cmr_example');
    expect(hashApiKey('cmr_example')).not.toBe(hashApiKey('cmr_example2'));
  });
});
