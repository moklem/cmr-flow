'use client';

import { SerwistProvider } from '@serwist/turbopack/react';

/**
 * Registers the field service worker (NFR-03, D-20). Mounted in the field layout only, never in the
 * root layout, and never in `next dev`. Both default behaviours that would hurt a driver are off:
 * cacheOnNavigation would cache token pages under their own URL, and reloadOnOnline would reload a
 * half-built capture when the signal returns.
 */
export function SwRegister({ children }: { children: React.ReactNode }) {
  return (
    <SerwistProvider
      swUrl="/serwist/sw.js"
      options={{ scope: '/' }}
      cacheOnNavigation={false}
      reloadOnOnline={false}
      disable={process.env.NODE_ENV !== 'production'}
    >
      {children}
    </SerwistProvider>
  );
}
