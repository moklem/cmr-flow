/// <reference lib="esnext" />
/// <reference lib="webworker" />
// Field service worker (NFR-03, D-20). Deliberately not the package default cache list: it would cache every
// HTML page, RSC payload and /api GET. Only the strategies below exist; anything not matched runs as a
// normal browser fetch (office routes, /status, /v, /api).
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist';
import {
  CacheFirst,
  ExpirationPlugin,
  NetworkFirst,
  NetworkOnly,
  Serwist,
  StaleWhileRevalidate,
  type RuntimeCaching,
  type SerwistPlugin,
} from 'serwist';

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const SHELL_CACHE = 'field-shell';

/**
 * Token pages are never stored under their own URL. Every navigation to /s/<token> (or /a/<token>)
 * is stored under ONE fixed key, so the cache holds no token in any URL. The page itself reads its
 * token from window.location (lib/client/capture-token.ts), never from the cached payload.
 */
function sharedShellKey(prefix: 's' | 'a'): SerwistPlugin {
  return {
    cacheKeyWillBeUsed: async () => new Request(new URL(`/${prefix}/_shell`, self.location.origin)),
    // Only a good HTML document may become the shell: never an error page or a redirect.
    cacheWillUpdate: async ({ response }) =>
      response.status === 200 && (response.headers.get('content-type') ?? '').includes('text/html') ? response : null,
  };
}

function shellRoute(prefix: 's' | 'a'): RuntimeCaching {
  const pattern = new RegExp(`^/${prefix}/[^/]+$`);
  return {
    matcher: ({ request, url }) => request.mode === 'navigate' && pattern.test(url.pathname),
    handler: new NetworkFirst({
      cacheName: SHELL_CACHE,
      networkTimeoutSeconds: 3,
      // One entry per prefix (/s and /a share the cache), one day.
      plugins: [sharedShellKey(prefix), new ExpirationPlugin({ maxEntries: 2, maxAgeSeconds: 86400 })],
    }),
  };
}

const serwist = new Serwist({
  // No precache: nothing token-bearing or data-bearing is ever stored ahead of time.
  precacheEntries: [],
  skipWaiting: true,
  clientsClaim: true,
  runtimeCaching: [
    { matcher: ({ url }) => url.pathname.startsWith('/api/'), handler: new NetworkOnly() },
    {
      matcher: ({ url }) => url.pathname.startsWith('/_next/static/'),
      handler: new CacheFirst({
        cacheName: 'next-static',
        plugins: [new ExpirationPlugin({ maxEntries: 80, maxAgeSeconds: 7 * 86400 })],
      }),
    },
    {
      matcher: ({ url }) => url.pathname.startsWith('/icons/') || url.pathname === '/manifest.webmanifest',
      handler: new StaleWhileRevalidate({ cacheName: 'field-assets' }),
    },
    shellRoute('s'),
    shellRoute('a'),
  ],
});

serwist.addEventListeners();
