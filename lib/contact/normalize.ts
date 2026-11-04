// Driver contact normalisation. Isomorphic: runs in the browser (type-twice form) and on the server
// (endpoint). No DOM, no Node APIs. Phone validation uses libphonenumber-js' small "min" build.
import { parsePhoneNumberFromString } from 'libphonenumber-js/min';
import { z } from 'zod';

export type ContactChannel = 'PHONE' | 'EMAIL';

export type ContactReason = 'empty' | 'phoneNeedsCountryCode' | 'phoneInvalid' | 'emailInvalid';

export type NormalizedContact =
  | { ok: true; value: string; display: string }
  | { ok: false; reason: ContactReason };

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[^\s@.]{2,}$/;

export function normalizeContact(channel: ContactChannel, raw: string): NormalizedContact {
  const input = raw.trim();
  if (input === '') return { ok: false, reason: 'empty' };

  if (channel === 'EMAIL') {
    const value = input.toLowerCase();
    if (value.length > 254 || !EMAIL_RE.test(value)) return { ok: false, reason: 'emailInvalid' };
    return { ok: true, value, display: value };
  }

  const withPlus = input.startsWith('00') ? '+' + input.slice(2) : input;
  if (!withPlus.startsWith('+')) return { ok: false, reason: 'phoneNeedsCountryCode' };
  const parsed = parsePhoneNumberFromString(withPlus);
  if (!parsed || !parsed.isValid()) return { ok: false, reason: 'phoneInvalid' };
  return { ok: true, value: parsed.number, display: parsed.formatInternational() };
}

/** True when both sides are valid and normalise to the same value (the type-twice check). */
export function contactsMatch(channel: ContactChannel, a: string, b: string): boolean {
  const x = normalizeContact(channel, a);
  const y = normalizeContact(channel, b);
  return x.ok && y.ok && x.value === y.value;
}

/** wa.me wants the number without the plus. */
export function whatsappDigits(e164: string): string {
  return e164.replace(/^\+/, '').replace(/\D/g, '');
}

/** Wire body of POST /api/internal/driver-contact; the value is normalised inside the route. */
export const contactBodySchema = z.object({
  statusToken: z.string().min(1).max(200),
  deviceId: z.string().trim().min(1).max(80),
  channel: z.enum(['PHONE', 'EMAIL']),
  value: z.string().max(320),
});
