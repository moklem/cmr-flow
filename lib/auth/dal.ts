import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { roleAllows, SESSION_COOKIE, verifySession, type OfficeRoleName, type SessionUser } from '@/lib/auth/session';

export { requireOfficeUser } from '@/lib/auth/guard';

/**
 * Data access layer for auth. There is deliberately no proxy.ts / middleware.ts: every office page
 * calls requireOfficePage and every office handler goes through requireOfficeUser (defense in
 * depth; Next advises against proxy-only auth).
 */

/** Current session in a Server Component / layout, or null. */
export async function getOfficeUser(): Promise<SessionUser | null> {
  return verifySession((await cookies()).get(SESSION_COOKIE)?.value);
}

/** For pages: redirect to /login when there is no valid session or the role is too low. */
export async function requireOfficePage(role: OfficeRoleName = 'clerk'): Promise<SessionUser> {
  const user = await getOfficeUser();
  if (!user) redirect('/login');
  if (!roleAllows(user.role, role)) redirect('/inbox');
  return user;
}
