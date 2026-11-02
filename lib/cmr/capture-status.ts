import { ApiError } from '@/lib/api/errors';
import { keyValues, type KeyValues } from '@/lib/cmr/fields';
import { cmrFieldsSchema } from '@/lib/cmr/schema';
import { prisma } from '@/lib/db';
import type { PrismaClient } from '@/generated/prisma/client';
import type { CaptureMoment, PipelineState, ReviewStatus } from '@/generated/prisma/enums';

const MOMENT_NAMES: Record<CaptureMoment, 'delivery_pod' | 'pickup' | 'terminal_arrival'> = {
  DELIVERY_POD: 'delivery_pod',
  PICKUP: 'pickup',
  TERMINAL_ARRIVAL: 'terminal_arrival',
};

type StoredFlag = { code?: unknown; severity?: unknown; field?: unknown; params?: unknown };

function flagsOf(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return (raw as StoredFlag[]).map((f) => ({
    code: f.code,
    severity: f.severity,
    field: f.field ?? null,
    params: f.params ?? null,
  }));
}

/** What the phone sees of its own record (status poll, confirm response, status page). */
export type CaptureStatus = {
  publicId: string;
  reviewStatus: ReviewStatus;
  pipelineState: PipelineState;
  moment: 'delivery_pod' | 'pickup' | 'terminal_arrival' | null;
  capturedAt: string;
  pages: { fileId: string; page: number | null; mime: string; url: string | null }[];
  flags: { code: string; severity: string; field: string | null; params: unknown }[];
  keyFields: KeyValues | null;
  match: { status: string; orderRef: string | null };
  rejectReason: string | null;
  confirmed: boolean;
  viewUrl: string | null;
  rescanUrl: string | null;
};

/**
 * The status document of one record, looked up by its 32-byte statusToken (never the publicId).
 * It carries no actor names and no order data beyond the matched reference (T-01-38, T-01-60).
 */
export async function loadCaptureStatus(statusToken: string, db: PrismaClient = prisma): Promise<CaptureStatus> {
  const rec = await db.cmrRecord.findUnique({
    where: { statusToken },
    select: {
      id: true,
      publicId: true,
      reviewStatus: true,
      pipelineState: true,
      captureMoment: true,
      captureLinkToken: true,
      capturedAt: true,
      currentVersion: true,
      flags: true,
      matchStatus: true,
      orderRef: true,
      rejectReason: true,
    },
  });
  if (!rec) throw new ApiError(404, 'NOT_FOUND', 'Record not found');

  const [files, view, current, confirmedCount] = await Promise.all([
    db.fileRef.findMany({
      where: { cmrId: rec.id, kind: 'ORIGINAL_PAGE' },
      orderBy: { page: 'asc' },
      select: { id: true, page: true, mime: true },
    }),
    db.shareLink.findFirst({
      where: { cmrId: rec.id, scope: 'VIEW' },
      orderBy: { createdAt: 'asc' },
      select: { token: true },
    }),
    rec.currentVersion > 0
      ? db.cmrVersion.findUnique({
          where: { cmrId_versionNo: { cmrId: rec.id, versionNo: rec.currentVersion } },
          select: { data: true },
        })
      : null,
    db.cmrVersion.count({ where: { cmrId: rec.id, reason: 'user_confirmed' } }),
  ]);

  const parsedData = current ? cmrFieldsSchema.safeParse(current.data) : null;
  const moment = rec.captureMoment ? MOMENT_NAMES[rec.captureMoment] : null;
  const viewToken = view?.token ?? null;

  return {
    publicId: rec.publicId,
    reviewStatus: rec.reviewStatus,
    pipelineState: rec.pipelineState,
    moment,
    capturedAt: rec.capturedAt.toISOString(),
    pages: files.map((f) => ({
      fileId: f.id,
      page: f.page,
      mime: f.mime,
      // The VIEW token opens the original bytes through the 01-03 files route (D-15).
      url: viewToken ? `/api/internal/files/${viewToken}/${f.id}` : null,
    })),
    flags: flagsOf(rec.flags) as CaptureStatus['flags'],
    keyFields: parsedData?.success ? keyValues(parsedData.data) : null,
    match: { status: rec.matchStatus, orderRef: rec.orderRef },
    rejectReason: rec.rejectReason,
    confirmed: confirmedCount > 0,
    viewUrl: viewToken ? `/v/${viewToken}` : null,
    rescanUrl: rec.captureLinkToken ? `/s/${rec.captureLinkToken}?moment=${moment ?? 'delivery_pod'}` : null,
  };
}
