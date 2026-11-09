import { describe, expect, it } from 'vitest';
import { clientIp, clientIpFromHeader } from '@/lib/api/client-ip';

// lib/env parses lazily; clientIp reads TRUSTED_PROXY_HOPS through it.
process.env.DATABASE_URL ??= 'postgresql://unit:unit@localhost:5432/unit';

describe('clientIpFromHeader (WR-02)', () => {
  it('takes the last entry for one trusted hop: the proxy appended the real address', () => {
    // The client sent "6.6.6.6" itself; Render appended what it saw.
    expect(clientIpFromHeader('6.6.6.6, 203.0.113.7', 1)).toBe('203.0.113.7');
    expect(clientIpFromHeader('203.0.113.7', 1)).toBe('203.0.113.7');
  });

  it('a spoofed leading entry does not change the result', () => {
    const a = clientIpFromHeader('1.1.1.1, 2.2.2.2, 203.0.113.7', 1);
    const b = clientIpFromHeader('9.9.9.9, 203.0.113.7', 1);
    expect(a).toBe('203.0.113.7');
    expect(b).toBe('203.0.113.7');
  });

  it('counts the configured number of trusted hops from the right', () => {
    expect(clientIpFromHeader('6.6.6.6, 203.0.113.7, 10.0.0.1', 2)).toBe('203.0.113.7');
    // fewer entries than hops: a trusted proxy is missing, the leftmost entry is the closest we have
    expect(clientIpFromHeader('203.0.113.7', 2)).toBe('203.0.113.7');
  });

  it('is undefined without a header, with hops 0, or for an absurd value', () => {
    expect(clientIpFromHeader(null, 1)).toBeUndefined();
    expect(clientIpFromHeader('', 1)).toBeUndefined();
    expect(clientIpFromHeader(' , ', 1)).toBeUndefined();
    expect(clientIpFromHeader('203.0.113.7', 0)).toBeUndefined();
    expect(clientIpFromHeader('x'.repeat(200), 1)).toBeUndefined();
  });

  it('clientIp reads the header of a request (default one hop)', () => {
    const r = new Request('http://x/', { headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.7' } });
    expect(clientIp(r)).toBe('203.0.113.7');
    expect(clientIp(new Request('http://x/'))).toBeUndefined();
    expect(clientIp(r, 0)).toBeUndefined();
  });
});
