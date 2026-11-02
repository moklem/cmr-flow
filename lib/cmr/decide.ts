import type { MutateCtx, MutationPlan, ProjectionPatch, VersionReason } from '@/lib/cmr/kernel-types';
import { keyValues } from '@/lib/cmr/fields';
import type { CmrFields } from '@/lib/cmr/schema';
import { loadIsoCountries } from '@/lib/data/loaders';
import { env } from '@/lib/env';
import { calibrateConfidence } from '@/lib/validation/calibrate';
import { compareWithOrder } from '@/lib/validation/compare';
import { evaluate } from '@/lib/validation/evaluate';
import {
  WINDOW_DAYS,
  cutReference,
  matchOrder,
  toMatchInput,
  toOrderLike,
  type MatchResult,
  type OrderLike,
} from '@/lib/validation/match';
import { validateFields } from '@/lib/validation/rules';
import type { Flag } from '@/lib/validation/types';

/**
 * The decision step, run INSIDE a mutate() callback (extraction now; phone confirmation 01-11 and
 * office edits 01-10 later). It only READS through ctx.tx; every write goes through the returned
 * plan parts, so the kernel stays the single writer. No network, no model call in here.
 *
 *   validate -> match (or clerk-chosen order) -> compare -> calibrate -> duplicate check -> evaluate
 *
 * A clerk decision is sticky: once an office user approved or rejected, re-evaluation refreshes
 * flags and match data but never touches reviewStatus/decidedBy/decidedAt (T-01-43).
 */

export type DecideInput = {
  /** Version data to evaluate: the extraction result, or the edited/confirmed data. */
  data: CmrFields;
  parseStatus: 'ok' | 'partial';
  /** Why we are evaluating: extraction, the phone confirmation or an office edit. */
  reason: VersionReason;
  /** An order a clerk picked by hand: counts as MATCHED (never exactRef). */
  manualOrderId?: string;
  /** Overrides; by default read from data.assertions and data.meta. */
  podAssertion?: 'present' | 'not_signed' | null;
  documentType?: 'cmr' | 'other' | 'unknown';
  userConfirmedPaths?: string[];
};

export type PlanEvent = MutationPlan['events'][number];

export type DecideOutput = {
  /** Calibrated data; the caller writes it as the new version. */
  data: CmrFields;
  events: PlanEvent[];
  projection: ProjectionPatch;
  webhooks: { event: string; data: unknown }[];
  decision: 'APPROVED' | 'NEEDS_REVIEW';
  reasons: string[];
  flags: Flag[];
  match: MatchResult;
};

const DAY_MS = 86_400_000;

function refPattern(): RegExp | undefined {
  try {
    return new RegExp(env.DSV_ORDER_REF_REGEX, 'i');
  } catch {
    return undefined; // a bad pattern must not stop decisions; exact matching then uses the raw text
  }
}

function overridesOf(meta: unknown): { page: number; reason: string }[] {
  const list = (meta as { qualityOverrides?: unknown } | null)?.qualityOverrides;
  if (!Array.isArray(list)) return [];
  return list
    .filter((x): x is { page: number; reason: string } => typeof x === 'object' && x !== null && 'page' in x)
    .map((x) => ({ page: Number(x.page), reason: String((x as { reason?: unknown }).reason ?? '') }));
}

export async function decideInTx(ctx: MutateCtx, input: DecideInput): Promise<DecideOutput> {
  const { tx, record } = ctx;
  const pattern = refPattern();

  // 1. validators (FR-B-13). `now` is the transaction clock, the window is relative to capture.
  const validated = validateFields(input.data, {
    now: ctx.now,
    captureDate: record.capturedAt,
    isoCountries: loadIsoCountries(),
  });

  // 2. candidate orders: the exact reference, the clerk's choice, and the +-10 day window.
  const printed = cutReference(keyValues(validated.data).dsvOrderRef.value, pattern);
  const from = new Date(record.capturedAt.getTime() - WINDOW_DAYS * DAY_MS);
  const to = new Date(record.capturedAt.getTime() + WINDOW_DAYS * DAY_MS);
  const rows = await tx.order.findMany({
    where: {
      OR: [
        { plannedPickupDate: { gte: from, lte: to } },
        ...(printed ? [{ dsvOrderId: { equals: printed, mode: 'insensitive' as const } }] : []),
        ...(input.manualOrderId ? [{ id: input.manualOrderId }] : []),
      ],
    },
    orderBy: { dsvOrderId: 'asc' },
  });
  const orders: OrderLike[] = rows.map((r) => toOrderLike(r));

  // 3. match
  const manual = input.manualOrderId ? orders.find((o) => o.id === input.manualOrderId) : undefined;
  const match: MatchResult = manual
    ? {
        status: 'MATCHED',
        score: 1,
        exactRef: false,
        orderId: manual.id,
        candidates: [{ orderId: manual.id, dsvOrderId: manual.dsvOrderId, score: 1 }],
      }
    : matchOrder(toMatchInput(validated.data), orders, { captureDate: record.capturedAt, refPattern: pattern });
  const chosen = match.orderId ? orders.find((o) => o.id === match.orderId) : undefined;

  // 4. compare + calibrate
  const compareIssues = chosen ? compareWithOrder(keyValues(validated.data), chosen) : [];
  const data = calibrateConfidence(validated.data, validated.issues, compareIssues);
  const kv = keyValues(data);

  // 5. duplicates (FR-X-04): an EARLIER, non-rejected record with the same page bytes, or the same
  // order (or printed reference) at the same capture moment. Read inside the locked transaction.
  const earlier = [{ createdAt: { lt: record.createdAt } }, { createdAt: record.createdAt, id: { lt: record.id } }];
  const pages = await tx.fileRef.findMany({
    where: { cmrId: record.id, kind: 'ORIGINAL_PAGE' },
    select: { sha256: true },
  });
  const hashes = pages.map((p) => p.sha256);
  const byHash = hashes.length
    ? await tx.cmrRecord.findFirst({
        where: {
          id: { not: record.id },
          reviewStatus: { not: 'REJECTED' },
          OR: earlier,
          files: { some: { kind: 'ORIGINAL_PAGE', sha256: { in: hashes } } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { publicId: true },
      })
    : null;
  const sameKey = [
    ...(match.orderId ? [{ orderId: match.orderId }] : []),
    ...(kv.dsvOrderRef.value ? [{ orderRef: kv.dsvOrderRef.value }] : []),
  ];
  const byOrder =
    !byHash && record.captureMoment && sameKey.length > 0
      ? await tx.cmrRecord.findFirst({
          where: {
            id: { not: record.id },
            reviewStatus: { not: 'REJECTED' },
            captureMoment: record.captureMoment,
            AND: [{ OR: earlier }, { OR: sameKey }],
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { publicId: true },
        })
      : null;
  const duplicateOf = byHash?.publicId ?? byOrder?.publicId ?? null;

  // 6. flags and decision
  const result = evaluate({
    data,
    ruleIssues: validated.issues,
    compareIssues,
    match: { status: match.status, exactRef: match.exactRef, orderId: match.orderId },
    moment: record.captureMoment ?? 'DELIVERY_POD',
    podAssertion: input.podAssertion ?? data.assertions?.podAssertion ?? null,
    parseStatus: input.parseStatus,
    documentType: input.documentType ?? data.meta.documentType.value ?? 'unknown',
    duplicateOf,
    qualityOverrides: overridesOf(record.meta),
    userConfirmedPaths: input.userConfirmedPaths ?? [],
    config: {
      autoApprove: env.AUTO_APPROVE,
      autoApproveThreshold: env.AUTO_APPROVE_THRESHOLD,
      confirmThreshold: env.CONFIRM_THRESHOLD,
    },
  });

  // 7. projection and events
  const projection: ProjectionPatch = {
    flags: result.flags,
    flagCodes: [...new Set(result.flags.map((f) => f.code))],
    matchStatus: match.status,
    matchScore: match.score,
    matchCandidates: match.candidates,
    orderId: match.orderId,
    orderRef: kv.dsvOrderRef.value,
    consigneeName: kv.consigneeName.value,
    deliveryCity: kv.deliveryCity.value,
  };

  const events: PlanEvent[] = [];
  const matchChanged =
    record.matchStatus !== match.status ||
    record.orderId !== match.orderId ||
    record.matchScore === null ||
    Math.abs(record.matchScore - match.score) > 1e-9;
  if (matchChanged) {
    events.push({
      type: 'matched',
      payload: {
        status: match.status,
        orderId: match.orderId,
        score: match.score,
        exactRef: match.exactRef,
        candidates: match.candidates,
        trigger: input.reason,
      },
    });
  }

  const webhooks: { event: string; data: unknown }[] = [];
  const hook = (event: string, status: 'APPROVED' | 'NEEDS_REVIEW') =>
    webhooks.push({
      event,
      data: {
        cmrId: record.id,
        publicId: record.publicId,
        reviewStatus: status,
        stage: record.stage,
        orderId: match.orderId,
        flags: result.flags,
      },
    });

  if (record.decidedBy === 'office') {
    // Sticky clerk decision: flags and match data refresh, the decision stays.
  } else if (result.decision === 'APPROVED') {
    projection.reviewStatus = 'APPROVED';
    projection.decidedBy = 'system';
    projection.decidedAt = ctx.now;
    if (record.reviewStatus !== 'APPROVED') {
      events.push({
        type: 'approved',
        payload: { by: 'system', rule: 'auto_approve', trigger: input.reason },
        asSystem: true,
      });
      hook('cmr.approved', 'APPROVED');
    }
  } else {
    projection.reviewStatus = 'NEEDS_REVIEW';
    projection.decidedBy = null;
    projection.decidedAt = null;
    if (record.reviewStatus === 'APPROVED') {
      // A system approval that no longer holds is reverted, with an audit event.
      events.push({
        type: 'flag_added',
        payload: {
          reason: 'system_approval_reverted',
          codes: projection.flagCodes ?? [],
          reasons: result.reasons,
          trigger: input.reason,
        },
        asSystem: true,
      });
    }
    if (record.reviewStatus !== 'NEEDS_REVIEW') hook('cmr.needs_review', 'NEEDS_REVIEW');
  }

  return {
    data,
    events,
    projection,
    webhooks,
    decision: result.decision,
    reasons: result.reasons,
    flags: result.flags,
    match,
  };
}
