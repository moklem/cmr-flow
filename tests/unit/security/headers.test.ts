import { describe, expect, it } from 'vitest';
import { buildCsp, buildSecurityHeaders } from '@/lib/security/headers';

const get = (h: { key: string; value: string }[], key: string) => h.find((e) => e.key === key)?.value;

describe('buildSecurityHeaders', () => {
  it('production over https: no eval, upgrade directive and HSTS', () => {
    const h = buildSecurityHeaders({ dev: false, https: true });
    const csp = get(h, 'Content-Security-Policy')!;
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain('upgrade-insecure-requests');
    expect(get(h, 'Strict-Transport-Security')).toBe('max-age=31536000');
  });

  it('development: eval allowed, no upgrade directive, no HSTS', () => {
    const h = buildSecurityHeaders({ dev: true, https: false });
    const csp = get(h, 'Content-Security-Policy')!;
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).not.toContain('upgrade-insecure-requests');
    expect(get(h, 'Strict-Transport-Security')).toBeUndefined();
  });

  it('production over http: no upgrade directive, no HSTS, no eval', () => {
    const h = buildSecurityHeaders({ dev: false, https: false });
    const csp = get(h, 'Content-Security-Policy')!;
    expect(csp).not.toContain('upgrade-insecure-requests');
    expect(csp).not.toContain('unsafe-eval');
    expect(get(h, 'Strict-Transport-Security')).toBeUndefined();
  });

  it.each([
    { dev: false, https: true },
    { dev: true, https: false },
    { dev: false, https: false },
  ])('every variant carries the fixed headers %j', (opts) => {
    const h = buildSecurityHeaders(opts);
    const csp = buildCsp(opts);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("default-src 'self'");
    expect(get(h, 'Content-Security-Policy')).toBe(csp);
    expect(get(h, 'X-Frame-Options')).toBe('DENY');
    expect(get(h, 'X-Content-Type-Options')).toBe('nosniff');
    expect(get(h, 'Referrer-Policy')).toBe('same-origin');
    expect(get(h, 'Permissions-Policy')).toContain('geolocation=()');
    expect(get(h, 'Permissions-Policy')).toContain('camera=(self)');
  });
});
