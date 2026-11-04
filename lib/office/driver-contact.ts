// Office-only: the driver's contact for a record (SPEC 24.8).
//
// Import this ONLY from app/(office)/**. Never from field routes, the status document, webhooks,
// the public API or the CSV export: the contact is personal data that lives outside the
// hash-chained audit log precisely so that it can be changed and deleted.
import type { PrismaClient } from '@/generated/prisma/client';
import { prisma } from '@/lib/db';
import type { ContactChannel } from '@/lib/contact/normalize';

export type DriverContactView = { channel: ContactChannel; value: string };

/**
 * record -> 'captured' event actor.ref -> ActorProfile.deviceId -> DriverContact.
 * Null for a record without a field device (Module A, system) or without a given contact.
 */
export async function loadDriverContactForRecord(
  cmrId: string,
  db: PrismaClient = prisma,
): Promise<DriverContactView | null> {
  const captured = await db.auditEvent.findFirst({
    where: { cmrId, type: 'captured' },
    orderBy: { seq: 'asc' },
    select: { actor: true },
  });
  const actor = captured?.actor as { ref?: unknown } | null | undefined;
  const ref =
    actor && typeof actor === 'object' && typeof actor.ref === 'string' ? actor.ref : null;
  if (!ref) return null;
  const profile = await db.actorProfile.findUnique({
    where: { id: ref },
    select: { deviceId: true },
  });
  if (!profile?.deviceId) return null;
  const contact = await db.driverContact.findUnique({
    where: { deviceId: profile.deviceId },
    select: { channel: true, value: true },
  });
  return contact ? { channel: contact.channel, value: contact.value } : null;
}
