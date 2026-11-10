import { ApiError } from '@/lib/api/errors';
import type { ActorInput } from '@/lib/cmr/actors';
import type { MutationPlan } from '@/lib/cmr/kernel-types';
import { mutate } from '@/lib/cmr/service';
import { prisma } from '@/lib/db';
import type { PrismaClient } from '@/generated/prisma/client';
import { FLAG_SEVERITY, type FlagCode } from '@/lib/validation/types';

/**
 * Office decisions (FR-O-03). Both go through mutate(), so each one is a hash-chained event by an
 * office actor, and the projection (reviewStatus, decidedBy, decidedAt, rejectReason) moves in the
 * same transaction as the event. decidedBy 'office' makes the decision sticky against flag refreshes
 * and re-evaluation that changes nothing; a reject always stays, an approval is reopened when the
 * data, the order link or the blocking flags change (decideInTx, SPEC 24.9). Only this module can
 * approve: the kernel refuses an approval by any actor other than an office user or an API client
 * (SPEC 24.4, 24.11).
 */

export const REJECT_REASON_MIN = 3;
export const REJECT_REASON_MAX = 500;

export type ReviewSummary = {
  id: string;
  publicId: string;
  reviewStatus: string;
  decidedBy: string | null;
  decidedAt: string | null;
  rejectReason: string | null;
};

/** A clerk (default) or an API key acting as a reviewer; `username` is the clerk name or the key name. */
type Reviewer = { username: string; kind?: 'office_user' | 'api_client' };

const actorOf = (user: Reviewer): ActorInput => ({ kind: user.kind ?? 'office_user', label: user.username });
/** Event payload marker; decidedBy stays 'office' in the projection (it means "an authorised decision"). */
const byOf = (user: Reviewer) => (user.kind === 'api_client' ? 'api' : 'office');

const hasBlockFlag = (codes: string[]) => codes.some((c) => FLAG_SEVERITY[c as FlagCode] === 'block');

async function summary(cmrId: string, db: PrismaClient): Promise<ReviewSummary> {
  const r = await db.cmrRecord.findUniqueOrThrow({
    where: { id: cmrId },
    select: { id: true, publicId: true, reviewStatus: true, decidedBy: true, decidedAt: true, rejectReason: true },
  });
  return { ...r, decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null };
}

/** NOT_REVIEWABLE while the document is still being read (or was never submitted for review). */
function assertReviewable(status: string) {
  if (status === 'PROCESSING' || status === 'NONE') {
    throw new ApiError(409, 'NOT_REVIEWABLE', 'The record is still being read and cannot be decided yet');
  }
}

export async function approveRecord(
  cmrId: string,
  user: Reviewer,
  note?: string,
  db: PrismaClient = prisma,
): Promise<ReviewSummary & { changed: boolean }> {
  const res = await mutate(
    cmrId,
    actorOf(user),
    (ctx): MutationPlan | null => {
      assertReviewable(ctx.record.reviewStatus);
      if (hasBlockFlag(ctx.record.flagCodes)) {
        throw new ApiError(422, 'BLOCKING_FLAGS', 'Resolve the blocking flags before approving');
      }
      // Already approved (by the system or an earlier click): nothing to do, no second event.
      if (ctx.record.reviewStatus === 'APPROVED') return null;
      return {
        events: [{ type: 'approved', payload: { by: byOf(user), note: note?.trim() ? note.trim() : null } }],
        projection: {
          reviewStatus: 'APPROVED',
          decidedBy: 'office',
          decidedAt: ctx.now,
          rejectReason: null,
        },
        webhooks: [
          {
            event: 'cmr.approved',
            data: {
              cmrId: ctx.record.id,
              publicId: ctx.record.publicId,
              reviewStatus: 'APPROVED',
              decidedBy: 'office',
              decidedAt: ctx.now.toISOString(),
            },
          },
        ],
      };
    },
    { db },
  );
  return { ...(await summary(cmrId, db)), changed: !res.noop };
}

export async function rejectRecord(
  cmrId: string,
  user: Reviewer,
  reason: string,
  db: PrismaClient = prisma,
): Promise<ReviewSummary & { changed: boolean }> {
  const text = reason.trim();
  if (text.length < REJECT_REASON_MIN || text.length > REJECT_REASON_MAX) {
    throw new ApiError(
      422,
      'REASON_REQUIRED',
      `A rejection reason of ${REJECT_REASON_MIN} to ${REJECT_REASON_MAX} characters is required`,
    );
  }
  const res = await mutate(
    cmrId,
    actorOf(user),
    (ctx): MutationPlan | null => {
      assertReviewable(ctx.record.reviewStatus);
      // Same decision, same reason: a repeated click writes nothing.
      if (ctx.record.reviewStatus === 'REJECTED' && ctx.record.rejectReason === text) return null;
      return {
        events: [{ type: 'rejected', payload: { by: byOf(user), reason: text } }],
        projection: {
          reviewStatus: 'REJECTED',
          decidedBy: 'office',
          decidedAt: ctx.now,
          rejectReason: text,
        },
        webhooks: [
          {
            event: 'cmr.rejected',
            data: {
              cmrId: ctx.record.id,
              publicId: ctx.record.publicId,
              reviewStatus: 'REJECTED',
              decidedBy: 'office',
              decidedAt: ctx.now.toISOString(),
              reason: text,
            },
          },
        ],
      };
    },
    { db },
  );
  return { ...(await summary(cmrId, db)), changed: !res.noop };
}
