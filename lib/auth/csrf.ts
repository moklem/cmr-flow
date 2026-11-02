import { ApiError } from '@/lib/api/errors';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Origin check for cookie-authenticated state changes (T-01-48). Together with sameSite=lax this
 * stops cross-site form posts. A missing Origin header on an unsafe method is refused too: browsers
 * always send it on fetch POSTs.
 */
export function assertSameOrigin(request: Request, baseUrl: string): void {
  if (!UNSAFE.has(request.method.toUpperCase())) return;
  let expected: string;
  try {
    expected = new URL(baseUrl).origin;
  } catch {
    throw new ApiError(403, 'CSRF_ORIGIN', 'Request origin not allowed');
  }
  if (request.headers.get('origin') !== expected) {
    throw new ApiError(403, 'CSRF_ORIGIN', 'Request origin not allowed');
  }
}
