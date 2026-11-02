import type { PrismaClient } from '@/generated/prisma/client';
import type { ActorKind } from '@/lib/audit/types';
import { prisma } from '@/lib/db';

export type VersionEntry = {
  versionNo: number;
  reason: string;
  role: ActorKind;
  name: string | null;
  at: Date;
  dataHash: string;
  data: unknown;
};

const ROLES: readonly ActorKind[] = ['field_user', 'office_user', 'api_client', 'system'];

/**
 * Read-only list of all versions of one record, oldest first, with the actor resolved from the
 * mutable ActorProfile (a redacted or missing profile gives name null, like loadHistory).
 */
export async function loadVersions(cmrId: string, db: PrismaClient = prisma): Promise<VersionEntry[]> {
  const rows = await db.cmrVersion.findMany({
    where: { cmrId },
    orderBy: { versionNo: 'asc' },
    select: { versionNo: true, reason: true, actorKind: true, actorRef: true, at: true, dataHash: true, data: true },
  });
  const refs = [...new Set(rows.map((r) => r.actorRef).filter((r): r is string => typeof r === 'string'))];
  const profiles = refs.length
    ? await db.actorProfile.findMany({
        where: { id: { in: refs } },
        select: { id: true, label: true, redactedAt: true },
      })
    : [];
  const byId = new Map(profiles.map((p) => [p.id, p]));
  return rows.map((r) => {
    const profile = r.actorRef ? byId.get(r.actorRef) : undefined;
    return {
      versionNo: r.versionNo,
      reason: r.reason,
      role: ROLES.includes(r.actorKind as ActorKind) ? (r.actorKind as ActorKind) : 'system',
      name: profile && profile.redactedAt === null ? profile.label : null,
      at: r.at,
      dataHash: r.dataHash,
      data: r.data,
    };
  });
}
