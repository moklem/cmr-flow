import { describe, expect, it } from 'vitest';
import { isCaptureLinkUsable } from '@/lib/office/capture-links';

const NOW = new Date('2026-11-10T12:00:00.000Z');

describe('isCaptureLinkUsable (D-15)', () => {
  it('is true for a link without expiry and revocation', () => {
    expect(isCaptureLinkUsable({ expiresAt: null, revokedAt: null }, NOW)).toBe(true);
  });

  it('is true while the expiry is in the future', () => {
    expect(isCaptureLinkUsable({ expiresAt: new Date(NOW.getTime() + 1), revokedAt: null }, NOW)).toBe(true);
  });

  it('is false when the expiry equals now (boundary)', () => {
    expect(isCaptureLinkUsable({ expiresAt: new Date(NOW), revokedAt: null }, NOW)).toBe(false);
  });

  it('is false after the expiry', () => {
    expect(isCaptureLinkUsable({ expiresAt: new Date(NOW.getTime() - 1000), revokedAt: null }, NOW)).toBe(false);
  });

  it('is false when revoked, even without an expiry or with a future one', () => {
    expect(isCaptureLinkUsable({ expiresAt: null, revokedAt: new Date(NOW.getTime() - 1000) }, NOW)).toBe(false);
    expect(
      isCaptureLinkUsable({ expiresAt: new Date(NOW.getTime() + 86_400_000), revokedAt: new Date(NOW) }, NOW),
    ).toBe(false);
  });
});
