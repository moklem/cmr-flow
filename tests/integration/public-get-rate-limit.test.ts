import 'dotenv/config';
import { describe, expect, it } from 'vitest';
import { GET as GET_ARRIVAL } from '@/app/api/internal/arrivals/[token]/route';
import { GET as GET_STATUS } from '@/app/api/internal/captures/[statusToken]/route';
import { GET as GET_LINK } from '@/app/api/internal/capture-links/[token]/route';
import { PUBLIC_LOOKUP_LIMIT, PUBLIC_STATUS_LIMIT } from '@/lib/api/rate-limit';
import { TEST_URL } from './helpers';

// The route handlers use the lazy singletons, which read DATABASE_URL.
process.env.DATABASE_URL = TEST_URL;

// TRUSTED_PROXY_HOPS defaults to 1: the last x-forwarded-for entry is the client address.
const call = (
  handler: (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>,
  path: string,
  key: string,
  token: string,
  ip: string,
) =>
  handler(new Request(`http://localhost${path}/${token}`, { headers: { 'x-forwarded-for': ip } }), {
    params: Promise.resolve({ [key]: token }),
  });

describe('rate limits on the public GET lookups (NFR-06)', () => {
  it('answers the 121st arrival lookup from one IP with 429 RATE_LIMITED and Retry-After', async () => {
    const ip = '203.0.113.10';
    for (let i = 1; i <= PUBLIC_LOOKUP_LIMIT; i++) {
      const res = await call(GET_ARRIVAL, '/api/internal/arrivals', 'token', `unknown-arrival-${i}`, ip);
      expect(res.status, `call ${i}`).toBe(404);
    }
    const limited = await call(GET_ARRIVAL, '/api/internal/arrivals', 'token', 'unknown-arrival-x', ip);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toMatch(/^\d+$/);
    const body = await limited.json();
    expect(body.error.code).toBe('RATE_LIMITED');
    // Reveals nothing about the token.
    expect(JSON.stringify(body)).not.toContain('unknown-arrival-x');

    // The capture-link lookup shares the bucket; a different IP is not affected.
    expect((await call(GET_LINK, '/api/internal/capture-links', 'token', 'nope', ip)).status).toBe(429);
    const other = await call(GET_ARRIVAL, '/api/internal/arrivals', 'token', 'unknown-arrival-y', '203.0.113.11');
    expect(other.status).toBe(404);
  });

  it('answers the 301st status poll from one IP with 429; the lookup budget is separate', async () => {
    const ip = '203.0.113.20';
    for (let i = 1; i <= PUBLIC_STATUS_LIMIT; i++) {
      const res = await call(GET_STATUS, '/api/internal/captures', 'statusToken', `unknown-status-${i % 7}`, ip);
      expect(res.status, `poll ${i}`).not.toBe(429);
    }
    const limited = await call(GET_STATUS, '/api/internal/captures', 'statusToken', 'unknown-status-x', ip);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toMatch(/^\d+$/);
    expect((await limited.json()).error.code).toBe('RATE_LIMITED');
    // Lookups of the same IP still work.
    expect((await call(GET_ARRIVAL, '/api/internal/arrivals', 'token', 'unknown', ip)).status).toBe(404);
    // A second IP polls freely.
    expect((await call(GET_STATUS, '/api/internal/captures', 'statusToken', 'unknown-status-1', '203.0.113.21')).status).not.toBe(429);
  });

  it('five phones polling every 2 seconds behind one venue IP never get a 429 and leave the lookup bucket untouched', async () => {
    const ip = '203.0.113.30';
    // One minute: 30 polls per phone, 5 phones, 5 different status tokens = 150 requests.
    for (let poll = 0; poll < 30; poll++) {
      for (let phone = 0; phone < 5; phone++) {
        const res = await call(GET_STATUS, '/api/internal/captures', 'statusToken', `venue-phone-${phone}`, ip);
        expect(res.status, `phone ${phone} poll ${poll}`).not.toBe(429);
      }
    }
    // The whole lookup budget is still there.
    for (let i = 1; i <= PUBLIC_LOOKUP_LIMIT; i++) {
      const res = await call(GET_ARRIVAL, '/api/internal/arrivals', 'token', `venue-arrival-${i}`, ip);
      expect(res.status, `lookup ${i}`).toBe(404);
    }
  });
});
