import { describe, expect, it } from 'vitest';
import { signWebhook, verifyWebhook } from '@/lib/webhooks/sign';

const SECRET = 'whsec_testsecret';
const BODY = '{"id":"evt_1","type":"cmr.approved"}';

describe('signWebhook / verifyWebhook (FR-API-03, D-14)', () => {
  it('produces t=<unix>,v1=<64 hex>', () => {
    expect(signWebhook(SECRET, 1_700_000_000, BODY)).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/);
  });

  it('is deterministic for the same input and differs with t', () => {
    expect(signWebhook(SECRET, 100, BODY)).toBe(signWebhook(SECRET, 100, BODY));
    expect(signWebhook(SECRET, 100, BODY)).not.toBe(signWebhook(SECRET, 101, BODY));
  });

  it('verifies a fresh signature', () => {
    const t = 1_700_000_000;
    expect(verifyWebhook(SECRET, signWebhook(SECRET, t, BODY), BODY, t + 10)).toBe(true);
  });

  it('rejects a changed body, a wrong secret, an old timestamp and a malformed header', () => {
    const t = 1_700_000_000;
    const header = signWebhook(SECRET, t, BODY);
    expect(verifyWebhook(SECRET, header, BODY + ' ', t)).toBe(false);
    expect(verifyWebhook('other', header, BODY, t)).toBe(false);
    expect(verifyWebhook(SECRET, header, BODY, t + 301)).toBe(false);
    expect(verifyWebhook(SECRET, header, BODY, t - 301)).toBe(false);
    expect(verifyWebhook(SECRET, header, BODY, t + 300)).toBe(true);
    expect(verifyWebhook(SECRET, 'garbage', BODY, t)).toBe(false);
    expect(verifyWebhook(SECRET, `t=${t},v1=abc`, BODY, t)).toBe(false);
    expect(verifyWebhook(SECRET, `v1=${'a'.repeat(64)},t=${t}`, BODY, t)).toBe(false);
  });
});
