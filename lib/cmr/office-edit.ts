import { dataHash } from '@/lib/audit/canonical';
import { ApiError } from '@/lib/api/errors';
import type { ActorInput } from '@/lib/cmr/actors';
import { decideInTx, type DecideOutput } from '@/lib/cmr/decide';
import { versionDiff } from '@/lib/cmr/diff';
import { applyEdits, type Edit } from '@/lib/cmr/edits';
import { listLeaves } from '@/lib/cmr/fields';
import type { MutateCtx, MutationPlan } from '@/lib/cmr/kernel-types';
import { cmrFieldsSchema, type CmrFields } from '@/lib/cmr/schema';
import { mutate } from '@/lib/cmr/service';
import { prisma } from '@/lib/db';
import type { PrismaClient } from '@/generated/prisma/client';

/**
 * Office corrections (FR-O-03). Every change runs through mutate(): a NEW version (the earlier ones
 * stay untouched), a hash-chained event by an office actor, and the decision step (decideInTx), so
 * flags, order match and the projection are re-derived exactly as after extraction.
 *
 * A clerk's edit never approves a record on its own (T-01-55): approval after an edit stays an
 * explicit clerk action. A decision the clerk already made (approved, rejected) stays (sticky), and
 * a system approval that no longer holds is reverted by decideInTx as before.
 */

type Clerk = { username: string };

const actorOf = (user: Clerk): ActorInput => ({ kind: 'office_user', label: user.username });

export type OfficeEditResult = {
  /** false when the edit changed nothing (same values): no version, no event. */
  changed: boolean;
  versionNo: number;
  reviewStatus: string;
  flagCodes: string[];
};

export type LinkOrderResult = OfficeEditResult & { orderId: string; dsvOrderId: string };

function currentData(ctx: MutateCtx): CmrFields {
  if (ctx.record.reviewStatus === 'PROCESSING' || ctx.record.reviewStatus === 'NONE' || !ctx.current) {
    throw new ApiError(409, 'NOT_REVIEWABLE', 'The record is still being read and cannot be edited yet');
  }
  const parsed = cmrFieldsSchema.safeParse(ctx.current.data);
  if (!parsed.success) {
    throw new ApiError(422, 'UNREADABLE_VERSION', 'The stored version cannot be read');
  }
  return parsed.data;
}

function parseStatusOf(ctx: MutateCtx): 'ok' | 'partial' {
  const status = (ctx.record.extraction as { parse?: { status?: unknown } } | null)?.parse?.status;
  return status === 'partial' ? 'partial' : 'ok';
}

/**
 * The order a clerk linked by hand must survive later re-evaluations (an edit re-runs matching,
 * and a hand-picked order may not be findable by the scoring). The last `matched` event tells.
 */
async function manualOrderOf(ctx: MutateCtx): Promise<string | undefined> {
  const { record, tx } = ctx;
  if (!record.orderId || record.matchStatus !== 'MATCHED') return undefined;
  const last = await tx.auditEvent.findFirst({
    where: { cmrId: record.id, type: 'matched' },
    orderBy: { seq: 'desc' },
    select: { payload: true },
  });
  const p = last?.payload as { by?: unknown; orderId?: unknown } | null;
  return p && p.by === 'office' && p.orderId === record.orderId ? record.orderId : undefined;
}

function tagMatchedByOffice(events: DecideOutput['events']): DecideOutput['events'] {
  return events.map((e) =>
    e.type === 'matched' ? { ...e, payload: { ...(e.payload as object), by: 'office' } } : e,
  );
}

/** T-01-55: a system approval that would only appear because of a clerk's edit is not granted. */
function holdApproval(ctx: MutateCtx, d: DecideOutput): DecideOutput {
  if (ctx.record.reviewStatus === 'APPROVED') return d;
  if (d.projection.reviewStatus !== 'APPROVED' || d.projection.decidedBy !== 'system') return d;
  return {
    ...d,
    projection: { ...d.projection, reviewStatus: 'NEEDS_REVIEW', decidedBy: null, decidedAt: null },
    events: d.events.filter((e) => !(e.type === 'approved' && e.asSystem)),
    webhooks: d.webhooks.filter((w) => w.event !== 'cmr.approved'),
  };
}

async function outcome(cmrId: string, db: PrismaClient, changed: boolean): Promise<OfficeEditResult> {
  const r = await db.cmrRecord.findUniqueOrThrow({
    where: { id: cmrId },
    select: { currentVersion: true, reviewStatus: true, flagCodes: true },
  });
  return { changed, versionNo: r.currentVersion, reviewStatus: r.reviewStatus, flagCodes: r.flagCodes };
}

export async function editFields(
  cmrId: string,
  user: Clerk,
  edits: readonly Edit[],
  db: PrismaClient = prisma,
): Promise<OfficeEditResult> {
  const res = await mutate(
    cmrId,
    actorOf(user),
    async (ctx): Promise<MutationPlan | null> => {
      const current = currentData(ctx);
      let next: CmrFields;
      try {
        next = applyEdits(current, edits, 'office');
      } catch (err) {
        throw new ApiError(422, 'INVALID_EDIT', err instanceof Error ? err.message : 'Invalid edit');
      }
      // Same values, same sources: nothing to record.
      if (versionDiff(current, next).length === 0) return null;

      const touchesRef = edits.some((e) => e.path === 'otherIndications.dsvOrderRef');
      const manualOrderId = touchesRef ? undefined : await manualOrderOf(ctx);
      const decided = holdApproval(
        ctx,
        await decideInTx(ctx, {
          data: next,
          parseStatus: parseStatusOf(ctx),
          reason: 'office_edit',
          manualOrderId,
          userConfirmedPaths: listLeaves(next)
            .filter((l) => l.field.source === 'user' || l.field.source === 'office')
            .map((l) => l.path),
        }),
      );
      return {
        version: { data: decided.data, reason: 'office_edit' },
        events: [
          { type: 'office_edit', payload: { paths: edits.map((e) => e.path) } },
          ...(manualOrderId ? tagMatchedByOffice(decided.events) : decided.events),
        ],
        projection: decided.projection,
        webhooks: decided.webhooks,
      };
    },
    { db },
  );
  return outcome(cmrId, db, !res.noop);
}

/**
 * Link a record to an order by hand (accepting a suggestion or picking one from the search).
 * Recorded as a `matched` event by the office actor; a manual link is MATCHED but never an exact
 * printed reference, so it can not trigger auto-approval.
 */
export async function linkOrder(
  cmrId: string,
  user: Clerk,
  orderId: string,
  db: PrismaClient = prisma,
): Promise<LinkOrderResult> {
  let dsvOrderId = '';
  const res = await mutate(
    cmrId,
    actorOf(user),
    async (ctx): Promise<MutationPlan | null> => {
      const current = currentData(ctx);
      const order = await ctx.tx.order.findUnique({ where: { id: orderId }, select: { id: true, dsvOrderId: true } });
      if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found');
      dsvOrderId = order.dsvOrderId;
      if (ctx.record.orderId === order.id && ctx.record.matchStatus === 'MATCHED') return null;

      const decided = holdApproval(
        ctx,
        await decideInTx(ctx, {
          data: current,
          parseStatus: parseStatusOf(ctx),
          reason: 'office_edit',
          manualOrderId: order.id,
        }),
      );
      const events = tagMatchedByOffice(decided.events);
      if (!events.some((e) => e.type === 'matched')) {
        events.unshift({ type: 'matched', payload: { by: 'office', orderId: order.id, trigger: 'office_edit' } });
      }
      // Calibration against the order may lower a confidence; only then is there a new version.
      const dataChanged = dataHash(decided.data) !== dataHash(current);
      return {
        ...(dataChanged ? { version: { data: decided.data, reason: 'office_edit' as const } } : {}),
        events,
        projection: decided.projection,
        webhooks: decided.webhooks,
      };
    },
    { db },
  );
  return { ...(await outcome(cmrId, db, !res.noop)), orderId, dsvOrderId };
}
