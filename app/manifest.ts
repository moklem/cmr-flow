import type { MetadataRoute } from 'next';

// Installable manifest. The scoped service worker (sw/sw.ts) is registered from the field layout only.
// start_url carries no token: a token must never be part of the installed app identity.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'CMR Flow',
    short_name: 'CMR Flow',
    description: 'Photograph a delivered CMR and send it. Works without signal.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#FFFFFF',
    theme_color: '#0F6B63',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
