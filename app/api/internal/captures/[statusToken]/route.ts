import { z } from 'zod';
import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { keyValues } from '@/lib/cmr/fields';
import { cmrFieldsSchema } from '@/lib/cmr/schema';
import { prisma } from '@/lib/db';
import type { CaptureMoment } from '@/generated/prisma/enums';

export const runtime = 'nodejs';

const MOMENT_NAMES: Record<CaptureMoment, string> = {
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

/**
 * Poll endpoint of the phone (FR-B-16). The key is the 32-byte statusToken, never the publicId.
 * Returns no actor names and is never cached (T-01-38).
 */
export const GET = defineRoute(
  { auth: 'none', params: z.object({ statusToken: z.string().min(1).max(200) }) },
  async ({ params }) => {
    const rec = await prisma.cmrRecord.findUnique({
      where: { statusToken: params.statusToken },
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
      prisma.fileRef.findMany({
        where: { cmrId: rec.id, kind: 'ORIGINAL_PAGE' },
        orderBy: { page: 'asc' },
        select: { id: true, page: true, mime: true },
      }),
      prisma.shareLink.findFirst({
        where: { cmrId: rec.id, scope: 'VIEW' },
        orderBy: { createdAt: 'asc' },
        select: { token: true },
      }),
      rec.currentVersion > 0
        ? prisma.cmrVersion.findUnique({
            where: { cmrId_versionNo: { cmrId: rec.id, versionNo: rec.currentVersion } },
            select: { data: true },
          })
        : null,
      prisma.cmrVersion.count({ where: { cmrId: rec.id, reason: 'user_confirmed' } }),
    ]);

    const parsedData = current ? cmrFieldsSchema.safeParse(current.data) : null;
    const moment = rec.captureMoment ? MOMENT_NAMES[rec.captureMoment] : null;
    const viewToken = view?.token ?? null;

    return Response.json(
      {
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
        flags: flagsOf(rec.flags),
        keyFields: parsedData?.success ? keyValues(parsedData.data) : null,
        match: { status: rec.matchStatus, orderRef: rec.orderRef },
        rejectReason: rec.rejectReason,
        confirmed: confirmedCount > 0,
        viewUrl: viewToken ? `/v/${viewToken}` : null,
        rescanUrl: rec.captureLinkToken ? `/s/${rec.captureLinkToken}?moment=${moment ?? 'delivery_pod'}` : null,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  },
);
