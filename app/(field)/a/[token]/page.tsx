import { Suspense } from 'react';
import { ArrivalShell } from './ArrivalShell';

// Thin client shell, like /s/<token>: the HTML does not depend on the token. The token is read on the
// client and checked through /api/internal/arrivals/{token}.
export default function ArrivalPage() {
  return (
    <Suspense fallback={null}>
      <ArrivalShell />
    </Suspense>
  );
}
