import { prisma } from '@/lib/db';

/** A VIEW share link that is neither expired nor revoked, or null. Callers show one generic message. */
export async function resolveViewLink(token: string): Promise<{ token: string; cmrId: string } | null> {
  const link = await prisma.shareLink.findUnique({ where: { token } });
  if (!link || link.scope !== 'VIEW' || link.revokedAt !== null) return null;
  if (link.expiresAt.getTime() <= Date.now()) return null;
  return { token: link.token, cmrId: link.cmrId };
}
