import type { NextConfig } from 'next';
import { withSerwist } from '@serwist/turbopack';
import createNextIntlPlugin from 'next-intl/plugin';
// Relative import: the @/ alias does not resolve in next.config.
import { buildSecurityHeaders } from './lib/security/headers';

const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

const nextConfig: NextConfig = {
  // pg-boss is not on Next's default external list; the adapter must stay external too.
  serverExternalPackages: ['pg-boss', '@prisma/adapter-pg'],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: buildSecurityHeaders({
          dev: process.env.NODE_ENV === 'development',
          https: (process.env.APP_BASE_URL ?? '').startsWith('https:'),
        }),
      },
    ];
  },
};

export default withNextIntl(withSerwist(nextConfig));
