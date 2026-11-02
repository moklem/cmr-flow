import type { MetadataRoute } from 'next';

// Manifest only. No service worker in Phase 1 (offline queue lives in the page context).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'CMR Flow',
    short_name: 'CMR Flow',
    start_url: '/',
    display: 'standalone',
    background_color: '#FFFFFF',
    theme_color: '#0F6B63',
  };
}
