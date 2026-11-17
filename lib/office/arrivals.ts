import { ApiError } from '@/lib/api/errors';
import { arrivalState, arrivalUrl, buildArrival, isArrivalUsable, type ArrivalState } from '@/lib/arrivals/logic';
import { qrPngDataUrl } from '@/lib/arrivals/qr';
import type { ArrivalCreate, ArrivalCreated } from '@/lib/arrivals/schema';
import { newToken } from '@/lib/cmr/ids';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { isCaptureLinkUsable } from '@/lib/office/capture-links';
import { compact } from '@/lib/validation/match';
import type { Arrival, CaptureLink, PrismaClient } from '@/generated/prisma/client';

// An arrival is one truck visit with its own QR code (SPEC 24.12). Like a capture link it is a plain
// capability row, not CMR domain state: it is written directly, never through the mutate() kernel.

/** Public URL a printed or shown QR code points at. */
export function arrivalLink(token: string): string {
  return arrivalUrl(env.APP_BASE_URL, token);
}

/** Is there an order with this number? Same normalisation as the matching step (letters and digits only, any case). */
export async function orderExists(dsvOrderId: string, db: PrismaClient = prisma): Promise<boolean> {
  const key = compact(dsvOrderId);
  if (!key) return false;
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Order"
    WHERE regexp_replace(upper("dsvOrderId"), '[^A-Z0-9]+', '', 'g') = ${key} LIMIT 1`;
  return rows.length > 0;
}

/** `createdBy` is "office:<username>" or "api:<key name>". */
export async function createArrival(
  input: ArrivalCreate,
  createdBy: string,
  db: PrismaClient = prisma,
  now: Date = new Date(),
): Promise<ArrivalCreated> {
  const built = buildArrival(input, now, env.ARRIVAL_LINK_DAYS);
  if (!built.ok) throw new ApiError(422, built.code, built.message);
  const row = await db.arrival.create({
    data: { token: newToken(), createdBy, ...built.value },
  });
  const url = arrivalLink(row.token);
  return {
    token: row.token,
    url,
    qrPngDataUrl: await qrPngDataUrl(url),
    dsvOrderId: row.dsvOrderId,
    terminal: row.terminal,
    gate: row.gate,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    orderKnown: await orderExists(row.dsvOrderId, db),
  };
}

/** Sets `revokedAt` once. Idempotent; never deletes (records keep the token as plain text). */
export async function revokeArrival(token: string, db: PrismaClient = prisma): Promise<{ token: string; revokedAt: Date }> {
  await db.arrival.updateMany({ where: { token, revokedAt: null }, data: { revokedAt: new Date() } });
  const row = await db.arrival.findUnique({ where: { token } });
  if (!row || !row.revokedAt) throw new ApiError(404, 'NOT_FOUND', 'Arrival not found');
  return { token: row.token, revokedAt: row.revokedAt };
}

/** The arrival when the token is known and usable, else null (unknown and unusable look the same to a prober). */
export async function findUsableArrival(
  token: string,
  db: PrismaClient = prisma,
  now: Date = new Date(),
): Promise<Arrival | null> {
  const row = await db.arrival.findUnique({ where: { token } });
  return row && isArrivalUsable(row, now) ? row : null;
}

export type CaptureCredential =
  | { kind: 'link'; link: Pick<CaptureLink, 'expiresAt' | 'revokedAt' | 'orderHint'> }
  | { kind: 'arrival'; arrival: Arrival };

/**
 * What the capture endpoint accepts in `x-capture-token`: a usable capture link (a location) or a
 * usable arrival (one visit). Tokens are random 32-byte values, so the two cannot collide.
 */
export async function resolveCaptureCredential(
  token: string,
  db: PrismaClient = prisma,
  now: Date = new Date(),
): Promise<CaptureCredential | null> {
  const link = await db.captureLink.findUnique({
    where: { token },
    select: { expiresAt: true, revokedAt: true, orderHint: true },
  });
  if (link) {
    // A known link answers for itself; an unusable one is not retried as an arrival.
    return isCaptureLinkUsable(link, now) ? { kind: 'link', link } : null;
  }
  const arrival = await findUsableArrival(token, db, now);
  return arrival ? { kind: 'arrival', arrival } : null;
}

export type ArrivalSummary = {
  token: string;
  dsvOrderId: string;
  terminal: string;
  gate: string | null;
  createdBy: string;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
  state: ArrivalState;
  captureCount: number;
};

export async function listArrivals(db: PrismaClient = prisma, now: Date = new Date(), limit = 200): Promise<ArrivalSummary[]> {
  const rows = await db.arrival.findMany({ orderBy: { createdAt: 'desc' }, take: limit });
  const counts = rows.length
    ? await db.cmrRecord.groupBy({
        by: ['arrivalToken'],
        where: { arrivalToken: { in: rows.map((r) => r.token) } },
        _count: { _all: true },
      })
    : [];
  const byToken = new Map(counts.map((c) => [c.arrivalToken, c._count._all]));
  return rows.map((r) => ({
    token: r.token,
    dsvOrderId: r.dsvOrderId,
    terminal: r.terminal,
    gate: r.gate,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
    revokedAt: r.revokedAt,
    state: arrivalState(r, now),
    captureCount: byToken.get(r.token) ?? 0,
  }));
}
