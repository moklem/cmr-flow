// Security response headers (NFR-06, D-20). Pure, so next.config.ts and the unit test share it.
//
// The CSP is the documented static 'unsafe-inline' form, not a nonce CSP: a nonce would force
// dynamic rendering of every page and needs proxy.ts, which buffers request bodies. 'unsafe-eval'
// exists only for the development server (React refresh); production never allows it.

export type SecurityHeaderOptions = {
  /** next dev: React refresh needs eval. */
  dev: boolean;
  /** APP_BASE_URL is https: upgrade-insecure-requests and HSTS only make sense then. */
  https: boolean;
};

export type HeaderEntry = { key: string; value: string };

export function buildCsp({ dev, https }: SecurityHeaderOptions): string {
  const scriptSrc = dev ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'" : "script-src 'self' 'unsafe-inline'";
  const directives = [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (https) directives.push('upgrade-insecure-requests');
  return directives.join('; ');
}

export function buildSecurityHeaders(opts: SecurityHeaderOptions): HeaderEntry[] {
  const headers: HeaderEntry[] = [
    { key: 'Content-Security-Policy', value: buildCsp(opts) },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'same-origin' },
    { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=()' },
  ];
  if (opts.https && !opts.dev) {
    headers.push({ key: 'Strict-Transport-Security', value: 'max-age=31536000' });
  }
  return headers;
}
