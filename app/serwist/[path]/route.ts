import { createSerwistRoute } from '@serwist/turbopack';

// Serves the field service worker at /serwist/sw.js with Service-Worker-Allowed: / (NFR-03).
// Built once at `next build`; nothing is precached (the worker ignores the manifest).
export const { dynamic, dynamicParams, revalidate, generateStaticParams, GET } = createSerwistRoute({
  swSrc: 'sw/sw.ts',
  additionalPrecacheEntries: [],
  useNativeEsbuild: true,
});
