import { ApiError } from '@/lib/api/errors';
import {
  readCookie,
  roleAllows,
  SESSION_COOKIE,
  verifySession,
  type OfficeRoleName,
  type SessionUser,
} from '@/lib/auth/session';

/**
 * Handler-side session check. It reads the Cookie header of the Request itself (no next/headers),
 * so route handlers stay testable without a Next request scope.
 */
export async function requireOfficeUser(
  request: Request,
  role: OfficeRoleName = 'clerk',
): Promise<SessionUser> {
  const user = await verifySession(readCookie(request.headers.get('cookie'), SESSION_COOKIE));
  if (!user) throw new ApiError(401, 'UNAUTHENTICATED', 'Log in to continue');
  if (!roleAllows(user.role, role)) throw new ApiError(403, 'FORBIDDEN', 'Not allowed');
  return user;
}
