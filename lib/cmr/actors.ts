import { sha256Hex } from '@/lib/audit/canonical';
import type { ActorKind, ChainActor } from '@/lib/audit/types';
import type { TxClient } from '@/lib/storage';

export type ActorInput = {
  kind: ActorKind;
  label?: string;
  deviceId?: string;
  locale?: string;
  ip?: string;
};

/** The non-null unique key of an actor. Same inputs, same key, so concurrent upserts converge. */
export function actorIdentityKey(input: Pick<ActorInput, 'kind' | 'deviceId' | 'label'>): string {
  return sha256Hex(`${input.kind}|${input.deviceId ?? ''}|${input.label ?? ''}`);
}

export const SYSTEM_ACTOR: ActorInput = { kind: 'system', label: 'system' };

/**
 * Resolve (or create) the pseudonymous ActorProfile and return the chain reference {ref, kind}.
 * Upsert on the single non-null `identityKey` column: Prisma issues a native INSERT ... ON
 * CONFLICT, so concurrent calls cannot duplicate (a compound key over nullable columns would,
 * because Postgres treats NULLs as distinct). Names, device IDs and IPs stay in the profile and
 * are never part of hashed data (D-11).
 */
export async function resolveActorRef(tx: TxClient, input: ActorInput): Promise<ChainActor> {
  const identityKey = actorIdentityKey(input);
  const profile = await tx.actorProfile.upsert({
    where: { identityKey },
    create: {
      identityKey,
      kind: input.kind,
      label: input.label ?? null,
      deviceId: input.deviceId ?? null,
      locale: input.locale ?? null,
      ip: input.ip ?? null,
    },
    // A non-empty no-op update keeps Prisma on the native INSERT ... ON CONFLICT DO UPDATE path
    // (an empty update falls back to find-then-create, which races).
    update: { identityKey },
    select: { id: true },
  });
  return { ref: profile.id, kind: input.kind };
}
