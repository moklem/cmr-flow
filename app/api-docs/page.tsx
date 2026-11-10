import type { Metadata } from 'next';
import ApiDocs from './ApiDocs';

export const metadata: Metadata = { title: 'CMR Flow API' };

/** Public API documentation: no office layout, no login, no data. */
export default function ApiDocsPage() {
  return (
    <main>
      <ApiDocs />
    </main>
  );
}
