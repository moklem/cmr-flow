import { ApiError } from '@/lib/api/errors';
import { newToken } from '@/lib/cmr/ids';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import type { PrismaClient } from '@/generated/prisma/client';

export type CaptureLinkState = 'active' | 'revoked' | 'expired';

/**
 * A capture link is usable when it is neither revoked nor expired (D-15). The capture endpoints answer
 * the same 404 for unusable and unknown links, so a probe cannot tell them apart.
 */
export function isCaptureLinkUsable(
  link: { expiresAt: Date | null; revokedAt: Date | null },
  now: Date = new Date(),
): boolean {
  if (link.revokedAt) return false;
  if (link.expiresAt && link.expiresAt.getTime() <= now.getTime()) return false;
  return true;
}

function stateOf(link: { expiresAt: Date | null; revokedAt: Date | null }, now: Date): CaptureLinkState {
  if (link.revokedAt) return 'revoked';
  return isCaptureLinkUsable(link, now) ? 'active' : 'expired';
}

/** Public URL a printed QR code points at. */
export function captureUrl(token: string): string {
  return `${env.APP_BASE_URL.replace(/\/+$/, '')}/s/${token}`;
}

export type CaptureLinkSummary = {
  token: string;
  label: string;
  orderHint: string | null;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
  state: CaptureLinkState;
  captureCount: number;
  url: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A capture link never lives forever (D-20): without an explicit future `expiresAt` or `expiresInDays`
 * (1 to 365) it expires after env CAPTURE_LINK_DAYS (default 90).
 */
export async function createCaptureLink(
  input: { label: string; orderHint?: string | null; expiresAt?: Date; expiresInDays?: number },
  db: PrismaClient = prisma,
  now: Date = new Date(),
): Promise<{ token: string; label: string; orderHint: string | null; url: string }> {
  let expiresAt: Date;
  if (input.expiresAt) {
    expiresAt = input.expiresAt;
    if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
      throw new ApiError(422, 'EXPIRY_IN_PAST', 'expiresAt must be in the future');
    }
  } else {
    const days = input.expiresInDays ?? env.CAPTURE_LINK_DAYS;
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      throw new ApiError(422, 'VALIDATION_ERROR', 'expiresInDays must be a whole number from 1 to 365');
    }
    expiresAt = new Date(now.getTime() + days * DAY_MS);
  }
  const created = await db.captureLink.create({
    data: { token: newToken(), label: input.label, orderHint: input.orderHint ?? null, expiresAt },
  });
  return { token: created.token, label: created.label, orderHint: created.orderHint, url: captureUrl(created.token) };
}

/** Sets `revokedAt` once. Idempotent: a second call leaves the first timestamp. Never deletes (the label stays joinable). */
export async function revokeCaptureLink(
  token: string,
  db: PrismaClient = prisma,
): Promise<{ token: string; label: string; revokedAt: Date }> {
  await db.captureLink.updateMany({ where: { token, revokedAt: null }, data: { revokedAt: new Date() } });
  const link = await db.captureLink.findUnique({ where: { token } });
  if (!link || !link.revokedAt) throw new ApiError(404, 'NOT_FOUND', 'Capture link not found');
  return { token: link.token, label: link.label, revokedAt: link.revokedAt };
}

export async function listCaptureLinks(
  db: PrismaClient = prisma,
  now: Date = new Date(),
): Promise<CaptureLinkSummary[]> {
  const links = await db.captureLink.findMany({ orderBy: { createdAt: 'desc' } });
  const counts = await db.cmrRecord.groupBy({
    by: ['captureLinkToken'],
    where: { captureLinkToken: { not: null } },
    _count: { _all: true },
  });
  const byToken = new Map(counts.map((c) => [c.captureLinkToken, c._count._all]));
  return links.map((l) => ({
    token: l.token,
    label: l.label,
    orderHint: l.orderHint,
    createdAt: l.createdAt,
    expiresAt: l.expiresAt,
    revokedAt: l.revokedAt,
    state: stateOf(l, now),
    captureCount: byToken.get(l.token) ?? 0,
    url: captureUrl(l.token),
  }));
}
