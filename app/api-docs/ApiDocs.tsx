'use client';

import dynamic from 'next/dynamic';
import '@scalar/api-reference-react/style.css';

// Scalar is bundled (no CDN). Fonts, telemetry, proxy and stored credentials are switched off so the page
// only talks to this origin and works under a strict CSP (T-02-65, T-02-67).
const ApiReferenceReact = dynamic(() => import('@scalar/api-reference-react').then((m) => m.ApiReferenceReact), {
  ssr: false,
});

export default function ApiDocs() {
  return (
    <ApiReferenceReact
      configuration={{
        url: '/api/v1/openapi.json',
        withDefaultFonts: false,
        telemetry: false,
        hideClientButton: true,
        persistAuth: false,
      }}
    />
  );
}
