/**
 * Webhook signature (SPEC 13, D-14): `X-CMR-Signature: t=<unix>,v1=<hex hmac_sha256(secret, t + "." + body)>`.
 * `t` is taken at send time for every attempt, the body string never changes between attempts.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export function signWebhook(secret: string, t: number, body: string): string {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

/** Receiver-side check, also used by tests and documented for subscribers (300 s replay window). */
export function verifyWebhook(secret: string, header: string, body: string, nowS: number, toleranceS = 300): boolean {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header);
  if (!m) return false;
  const t = Number(m[1]);
  if (!Number.isSafeInteger(t) || Math.abs(nowS - t) > toleranceS) return false;
  const expected = createHmac('sha256', secret).update(`${m[1]}.${body}`).digest();
  const given = Buffer.from(m[2]!, 'hex');
  return given.length === expected.length && timingSafeEqual(expected, given);
}
