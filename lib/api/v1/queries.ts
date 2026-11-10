/**
 * Read queries behind /api/v1. Every query has a narrow `select`: no `meta`, `extraction`,
 * `captureLinkToken`, `statusToken` and no DriverContact ever leaves the database layer (T-02-35).
 */
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import type { ReviewStatus, Origin } from '@/generated/prisma/enums';
import { encodeCursor, type Cursor } from '@/lib/api/v1/cursor';
import {
  serializeCmrFull,
  serializeCmrSummary,
  serializeEvent,
  serializeOrder,
  serializeVersion,
} from '@/lib/api/v1/serialize';
import type { CmrFullApi, CmrSummaryApi, EventApi, VersionApi } from '@/lib/api/v1/spec/cmrs';
import type { OrderApi } from '@/lib/api/v1/spec/orders';
import { prisma } from '@/lib/db';

const SUMMARY_SELECT = {
  id: true,
  publicId: true,
  origin: true,
  stage: true,
  reviewStatus: true,
  captureMoment: true,
  matchStatus: true,
  matchScore: true,
  flagCodes: true,
  routeVerdict: true,
  currentVersion: true,
  capturedAt: true,
  decidedAt: true,
  updatedAt: true,
  order: { select: { dsvOrderId: true } },
} satisfies Prisma.CmrRecordSelect;

const FILE_SELECT = { id: true, kind: true, page: true, mime: true, sha256: true, bytes: true } satisfies Prisma.FileRefSelect;

export type ListCmrsParams = {
  limit: number;
  cursor?: Cursor;
  since?: string;
  status?: ReviewStatus;
  flag?: string;
  origin?: Origin;
  dsvOrderId?: string;
};

/**
 * The changes feed: (updatedAt asc, id asc) with a keyset cursor, so resuming from `nextCursor`
 * neither repeats nor skips rows and a record that changes again re-appears later in the feed.
 */
export async function listCmrs(
  params: ListCmrsParams,
  db: PrismaClient = prisma,
): Promise<{ items: CmrSummaryApi[]; nextCursor: string | null }> {
  const and: Prisma.CmrRecordWhereInput[] = [];
  if (params.cursor) {
    const t = new Date(params.cursor.t);
    and.push({ OR: [{ updatedAt: { gt: t } }, { updatedAt: t, id: { gt: params.cursor.id } }] });
  }
  if (params.since) and.push({ updatedAt: { gte: new Date(params.since) } });
  if (params.status) and.push({ reviewStatus: params.status });
  if (params.flag) and.push({ flagCodes: { has: params.flag } });
  if (params.origin) and.push({ origin: params.origin });
  if (params.dsvOrderId) {
    const order = await db.order.findUnique({ where: { dsvOrderId: params.dsvOrderId }, select: { id: true } });
    if (!order) return { items: [], nextCursor: null };
    and.push({ orderId: order.id });
  }

  const rows = await db.cmrRecord.findMany({
    where: and.length > 0 ? { AND: and } : undefined,
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    take: params.limit + 1,
    select: SUMMARY_SELECT,
  });
  const page = rows.slice(0, params.limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > params.limit && last ? encodeCursor({ t: last.updatedAt.toISOString(), id: last.id }) : null;
  return { items: page.map(serializeCmrSummary), nextCursor };
}

export async function getCmrFull(id: string, db: PrismaClient = prisma): Promise<CmrFullApi | null> {
  const row = await db.cmrRecord.findUnique({
    where: { id },
    select: {
      ...SUMMARY_SELECT,
      flags: true,
      routeCheck: true,
      headSeq: true,
      headHash: true,
      files: { select: FILE_SELECT, orderBy: [{ page: 'asc' }, { createdAt: 'asc' }] },
    },
  });
  if (!row) return null;
  const current =
    row.currentVersion > 0
      ? await db.cmrVersion.findUnique({
          where: { cmrId_versionNo: { cmrId: id, versionNo: row.currentVersion } },
          select: { dataHash: true, data: true },
        })
      : null;
  return serializeCmrFull(row, current);
}

export async function cmrExists(id: string, db: PrismaClient = prisma): Promise<boolean> {
  return (await db.cmrRecord.findUnique({ where: { id }, select: { id: true } })) !== null;
}

/** null when the record does not exist. */
export async function listVersions(id: string, db: PrismaClient = prisma): Promise<VersionApi[] | null> {
  if (!(await cmrExists(id, db))) return null;
  const rows = await db.cmrVersion.findMany({
    where: { cmrId: id },
    orderBy: { versionNo: 'asc' },
    select: { versionNo: true, reason: true, actorRef: true, actorKind: true, at: true, dataHash: true, data: true },
  });
  return rows.map(serializeVersion);
}

/** null when the record does not exist. */
export async function listEvents(id: string, db: PrismaClient = prisma): Promise<EventApi[] | null> {
  if (!(await cmrExists(id, db))) return null;
  const rows = await db.auditEvent.findMany({
    where: { cmrId: id },
    orderBy: { seq: 'asc' },
    select: { seq: true, type: true, at: true, actor: true, payload: true, prevHash: true, hash: true },
  });
  return rows.map(serializeEvent);
}

/** The file only when it belongs to this record (T-02-36): both ids are in the query. */
export async function getFile(
  cmrId: string,
  fileId: string,
  db: PrismaClient = prisma,
): Promise<{ blobId: string; mime: string; sha256: string; bytes: number } | null> {
  return db.fileRef.findFirst({
    where: { id: fileId, cmrId },
    select: { blobId: true, mime: true, sha256: true, bytes: true },
  });
}

export async function getOrder(dsvOrderId: string, db: PrismaClient = prisma): Promise<OrderApi | null> {
  const row = await db.order.findUnique({
    where: { dsvOrderId },
    select: {
      dsvOrderId: true,
      customerRef: true,
      sender: true,
      consignee: true,
      carrier: true,
      takingOverPlace: true,
      deliveryPlace: true,
      plannedPickupDate: true,
      goods: true,
      tractorPlate: true,
      trailerPlate: true,
      dangerousGoods: true,
      consigneeAcceptsDigital: true,
      agreements: true,
      payments: true,
      cod: true,
      podStatus: true,
      cmrs: { select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
    },
  });
  if (!row) return null;
  return serializeOrder(row, row.cmrs.map((c) => c.id));
}
