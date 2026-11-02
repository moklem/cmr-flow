import { Suspense } from 'react';
import { StatusShell } from './StatusShell';

// Thin client shell, like /s/{token}: the HTML does not depend on the token and nothing is read
// from the database here. The token is read on the client and used against the status endpoint.
export default function StatusPage() {
  return (
    <Suspense fallback={null}>
      <StatusShell />
    </Suspense>
  );
}
