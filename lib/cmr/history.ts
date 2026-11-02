import { prisma } from '@/lib/db';
import type { PrismaClient } from '@/generated/prisma/client';
import type { ActorKind } from '@/lib/audit/types';

export type HistoryEntry = {
  seq: number;
  type: string;
  at: Date;
  role: ActorKind;
  /** null when the profile was redacted (FR-T-04) or no longer resolves */
  name: string | null;
  redacted: boolean;
  shortHash: string;
};

const ROLES: readonly ActorKind[] = ['field_user', 'office_user', 'api_client', 'system'];

function toRole(kind: unknown): ActorKind {
  return ROLES.includes(kind as ActorKind) ? (kind as ActorKind) : 'system';
}

/**
 * Read-only event list for the public verify page. Names are resolved from the mutable
 * ActorProfile at read time (D-11): the chain only holds a pseudonymous ref, so redaction removes
 * the name without touching hashed data. Device IDs and IPs are never returned.
 */
export async function loadHistory(cmrId: string, db: PrismaClient = prisma): Promise<HistoryEntry[]> {
  const events = await db.auditEvent.findMany({
    where: { cmrId },
    orderBy: { seq: 'asc' },
    select: { seq: true, type: true, at: true, actor: true, hash: true },
  });

  const refs = [
    ...new Set(
      events
        .map((e) => (e.actor as { ref?: unknown } | null)?.ref)
        .filter((r): r is string => typeof r === 'string'),
    ),
  ];
  const profiles = refs.length
    ? await db.actorProfile.findMany({
        where: { id: { in: refs } },
        select: { id: true, label: true, redactedAt: true },
      })
    : [];
  const byId = new Map(profiles.map((p) => [p.id, p]));

  return events.map((e) => {
    const actor = e.actor as { ref?: string; kind?: unknown } | null;
    const profile = actor?.ref ? byId.get(actor.ref) : undefined;
    const redacted = !profile || profile.redactedAt !== null;
    return {
      seq: e.seq,
      type: e.type,
      at: e.at,
      role: toRole(actor?.kind),
      name: redacted ? null : (profile?.label ?? null),
      redacted,
      shortHash: e.hash.slice(0, 12),
    };
  });
}
