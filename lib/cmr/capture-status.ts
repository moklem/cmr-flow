import { ApiError } from '@/lib/api/errors';
import { arrivalPath } from '@/lib/arrivals/logic';
import { prisma } from '@/lib/db';
import type { PrismaClient } from '@/generated/prisma/client';
import type { CaptureMoment, PipelineState, ReviewStatus } from '@/generated/prisma/enums';

const MOMENT_NAMES: Record<CaptureMoment, 'delivery_pod' | 'pickup' | 'terminal_arrival'> = {
  DELIVERY_POD: 'delivery_pod',
  PICKUP: 'pickup',
  TERMINAL_ARRIVAL: 'terminal_arrival',
};

/**
 * What the phone sees of its own record (status poll, status page): receipt, capture time, page
 * count and the decision. The extraction result (key fields, flags, order data) is visible only in
 * the back office (SPEC 24.4, T-r7w-02).
 */
export type CaptureStatus = {
  publicId: string;
  reviewStatus: ReviewStatus;
  pipelineState: PipelineState;
  moment: 'delivery_pod' | 'pickup' | 'terminal_arrival' | null;
  capturedAt: string;
  pages: { fileId: string; page: number | null; mime: string; url: string | null }[];
  rejectReason: string | null;
  viewUrl: string | null;
  rescanUrl: string | null;
};

/**
 * The status document of one record, looked up by its 32-byte statusToken (never the publicId).
 * It carries no actor names, no order data and no extraction result (T-01-38, T-01-60, T-r7w-02).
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
      arrivalToken: true,
      capturedAt: true,
      rejectReason: true,
    },
  });
  if (!rec) throw new ApiError(404, 'NOT_FOUND', 'Record not found');

  const [files, view] = await Promise.all([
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
  ]);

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
    rejectReason: rec.rejectReason,
    viewUrl: viewToken ? `/v/${viewToken}` : null,
    // An arrival goes back to its own page (it has no workflow choice); a location link to the capture flow.
    rescanUrl: rec.arrivalToken
      ? arrivalPath(rec.arrivalToken)
      : rec.captureLinkToken
        ? `/s/${rec.captureLinkToken}?moment=${moment ?? 'delivery_pod'}`
        : null,
  };
}
