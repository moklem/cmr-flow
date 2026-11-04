import { describe, expect, it } from 'vitest';
import { contactsMatch, normalizeContact, whatsappDigits } from '@/lib/contact/normalize';

describe('normalizeContact PHONE', () => {
  it('turns a spaced international number into E.164 and keeps a readable display', () => {
    const r = normalizeContact('PHONE', '+49 170 1234567');
    expect(r).toEqual({ ok: true, value: '+491701234567', display: '+49 170 1234567' });
  });

  it('treats a leading 00 as +', () => {
    const r = normalizeContact('PHONE', '0049 170 1234567');
    expect(r.ok && r.value).toBe('+491701234567');
  });

  it('asks for a country code when the number has none', () => {
    expect(normalizeContact('PHONE', '0170 1234567')).toEqual({ ok: false, reason: 'phoneNeedsCountryCode' });
  });

  it('rejects an implausible number', () => {
    expect(normalizeContact('PHONE', '+49 12')).toEqual({ ok: false, reason: 'phoneInvalid' });
    expect(normalizeContact('PHONE', '+49 abc')).toEqual({ ok: false, reason: 'phoneInvalid' });
  });

  it('reports empty input', () => {
    expect(normalizeContact('PHONE', '')).toEqual({ ok: false, reason: 'empty' });
    expect(normalizeContact('PHONE', '   ')).toEqual({ ok: false, reason: 'empty' });
  });
});

describe('normalizeContact EMAIL', () => {
  it('trims and lowercases', () => {
    const r = normalizeContact('EMAIL', '  Driver@Example.COM ');
    expect(r).toEqual({ ok: true, value: 'driver@example.com', display: 'driver@example.com' });
  });

  it('rejects bad syntax and over-long addresses', () => {
    for (const bad of ['driver@example', 'a b@x.de', 'no-at-sign.de', 'a@@x.de', '@x.de', 'a@x.d']) {
      expect(normalizeContact('EMAIL', bad), bad).toEqual({ ok: false, reason: 'emailInvalid' });
    }
    const long = 'a'.repeat(250) + '@x.de';
    expect(normalizeContact('EMAIL', long)).toEqual({ ok: false, reason: 'emailInvalid' });
  });

  it('reports empty input', () => {
    expect(normalizeContact('EMAIL', '')).toEqual({ ok: false, reason: 'empty' });
  });
});

describe('contactsMatch', () => {
  it('compares normalised values', () => {
    expect(contactsMatch('PHONE', '+49 170 1234567', '+491701234567')).toBe(true);
    expect(contactsMatch('EMAIL', 'Driver@example.com', ' driver@EXAMPLE.com')).toBe(true);
  });

  it('is false for different or invalid values', () => {
    expect(contactsMatch('EMAIL', 'a@x.de', 'b@x.de')).toBe(false);
    expect(contactsMatch('PHONE', '+49 170 1234567', '+49 170 1234568')).toBe(false);
    expect(contactsMatch('PHONE', '0170 1234567', '0170 1234567')).toBe(false);
    expect(contactsMatch('EMAIL', '', '')).toBe(false);
  });
});

describe('whatsappDigits', () => {
  it('strips the plus', () => {
    expect(whatsappDigits('+491701234567')).toBe('491701234567');
  });
});
