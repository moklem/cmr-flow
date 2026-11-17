import { describe, expect, it } from 'vitest';
import {
  arrivalOrderRef,
  arrivalPath,
  arrivalState,
  arrivalUrl,
  buildArrival,
  isArrivalUsable,
  toArrivalMeta,
} from '@/lib/arrivals/logic';
import { arrivalCreateSchema } from '@/lib/arrivals/schema';

const NOW = new Date('2026-11-10T12:00:00.000Z');
const DAY = 86_400_000;

describe('isArrivalUsable / arrivalState', () => {
  it('is usable without expiry and revocation', () => {
    expect(isArrivalUsable({ expiresAt: null, revokedAt: null }, NOW)).toBe(true);
    expect(arrivalState({ expiresAt: null, revokedAt: null }, NOW)).toBe('active');
  });

  it('is usable until the expiry and dead from the expiry instant on', () => {
    expect(isArrivalUsable({ expiresAt: new Date(NOW.getTime() + 1), revokedAt: null }, NOW)).toBe(true);
    expect(isArrivalUsable({ expiresAt: new Date(NOW), revokedAt: null }, NOW)).toBe(false);
    expect(arrivalState({ expiresAt: new Date(NOW.getTime() - 1000), revokedAt: null }, NOW)).toBe('expired');
  });

  it('is revoked whatever the expiry says', () => {
    const revokedAt = new Date(NOW.getTime() - 1000);
    expect(isArrivalUsable({ expiresAt: null, revokedAt }, NOW)).toBe(false);
    expect(arrivalState({ expiresAt: new Date(NOW.getTime() + DAY), revokedAt }, NOW)).toBe('revoked');
    expect(arrivalState({ expiresAt: new Date(NOW.getTime() - DAY), revokedAt }, NOW)).toBe('revoked');
  });
});

describe('arrival URLs', () => {
  it('points the QR code at /a/<token> and tolerates a trailing slash on the base', () => {
    expect(arrivalPath('abc')).toBe('/a/abc');
    expect(arrivalUrl('https://cmr.example.test', 'abc')).toBe('https://cmr.example.test/a/abc');
    expect(arrivalUrl('https://cmr.example.test///', 'abc')).toBe('https://cmr.example.test/a/abc');
  });
});

describe('arrivalCreateSchema', () => {
  it('accepts order, terminal and an optional gate and expiry', () => {
    const ok = arrivalCreateSchema.safeParse({
      dsvOrderId: 'DSV-RD-2026-100001',
      terminal: 'Terminal Nord',
      gate: '12',
      expiresAt: '2026-11-11T12:00:00Z',
    });
    expect(ok.success).toBe(true);
    expect(arrivalCreateSchema.safeParse({ dsvOrderId: 'ABC', terminal: 'T' }).success).toBe(true);
  });

  it('trims the text fields', () => {
    const r = arrivalCreateSchema.parse({ dsvOrderId: '  DSV-1  ', terminal: '  Hall 3 ', gate: ' 7 ' });
    expect(r).toMatchObject({ dsvOrderId: 'DSV-1', terminal: 'Hall 3', gate: '7' });
  });

  it('refuses a bad order number, an empty terminal, a long gate and unknown keys', () => {
    expect(arrivalCreateSchema.safeParse({ dsvOrderId: 'x', terminal: 'T' }).success).toBe(false);
    expect(arrivalCreateSchema.safeParse({ dsvOrderId: 'DSV 1 2', terminal: 'T' }).success).toBe(false);
    expect(arrivalCreateSchema.safeParse({ dsvOrderId: 'DSV-1', terminal: '   ' }).success).toBe(false);
    expect(arrivalCreateSchema.safeParse({ dsvOrderId: 'DSV-1', terminal: 'T', gate: 'g'.repeat(21) }).success).toBe(false);
    expect(arrivalCreateSchema.safeParse({ dsvOrderId: 'DSV-1', terminal: 'T', extra: 1 }).success).toBe(false);
    expect(arrivalCreateSchema.safeParse({ dsvOrderId: 'DSV-1', terminal: 'T', expiresAt: 'tomorrow' }).success).toBe(false);
  });
});

describe('buildArrival', () => {
  it('turns an empty gate into null and gives a missing expiry the default lifetime (7 days)', () => {
    const r = buildArrival({ dsvOrderId: 'DSV-1', terminal: 'Hall 3', gate: '' }, NOW);
    expect(r).toEqual({
      ok: true,
      value: { dsvOrderId: 'DSV-1', terminal: 'Hall 3', gate: null, expiresAt: new Date(NOW.getTime() + 7 * DAY) },
    });
  });

  it('uses the configured default days when the body has no expiry and never leaves it null', () => {
    const r = buildArrival({ dsvOrderId: 'DSV-1', terminal: 'Hall 3' }, NOW, 30);
    expect(r).toMatchObject({ ok: true, value: { expiresAt: new Date(NOW.getTime() + 30 * DAY) } });
  });

  it('keeps a gate and a future expiry', () => {
    const r = buildArrival(
      { dsvOrderId: 'DSV-1', terminal: 'Hall 3', gate: '4', expiresAt: '2026-11-10T18:00:00.000Z' },
      NOW,
    );
    expect(r).toEqual({
      ok: true,
      value: { dsvOrderId: 'DSV-1', terminal: 'Hall 3', gate: '4', expiresAt: new Date('2026-11-10T18:00:00.000Z') },
    });
  });

  it('refuses an expiry that is now or in the past', () => {
    for (const expiresAt of ['2026-11-10T12:00:00.000Z', '2026-11-09T12:00:00.000Z']) {
      const r = buildArrival({ dsvOrderId: 'DSV-1', terminal: 'Hall 3', expiresAt }, NOW);
      expect(r).toMatchObject({ ok: false, code: 'EXPIRY_IN_PAST' });
    }
  });
});

describe('arrival meta on a record', () => {
  it('keeps order, terminal and gate but never the token', () => {
    const meta = toArrivalMeta({ dsvOrderId: 'DSV-1', terminal: 'Hall 3', gate: null });
    expect(meta).toEqual({ dsvOrderId: 'DSV-1', terminal: 'Hall 3', gate: null });
    expect(Object.keys(meta)).not.toContain('token');
  });

  it('reads the order number defensively', () => {
    expect(arrivalOrderRef({ arrival: { dsvOrderId: ' DSV-1 ' } })).toBe('DSV-1');
    expect(arrivalOrderRef({ arrival: { dsvOrderId: '' } })).toBeNull();
    expect(arrivalOrderRef({ arrival: 'x' })).toBeNull();
    expect(arrivalOrderRef({ orderHint: 'DSV-1' })).toBeNull();
    expect(arrivalOrderRef(null)).toBeNull();
    expect(arrivalOrderRef(undefined)).toBeNull();
  });
});
