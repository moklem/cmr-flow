import { Suspense } from 'react';
import { CaptureShell } from './CaptureShell';

// Thin client shell (RESEARCH Pattern 7): the HTML does not depend on the token. The token is read
// on the client and validated through /api/internal/capture-links/{token}.
export default function CapturePage() {
  return (
    <Suspense fallback={null}>
      <CaptureShell />
    </Suspense>
  );
}
