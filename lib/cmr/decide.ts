import { arrivalOrderRef } from '@/lib/arrivals/logic';
import type { AutoApprovalClaim, MutateCtx, MutationPlan, ProjectionPatch, VersionReason } from '@/lib/cmr/kernel-types';
import { versionDiff } from '@/lib/cmr/diff';
import { keyValues } from '@/lib/cmr/fields';
import { cmrFieldsSchema, type CmrFields } from '@/lib/cmr/schema';
import { loadIsoCountries } from '@/lib/data/loaders';
import { env } from '@/lib/env';
import { decideAutoApproval, hardStopsIn, type MatchBasis } from '@/lib/validation/auto-approve';
import { calibrateConfidence } from '@/lib/validation/calibrate';
import { compareWithOrder } from '@/lib/validation/compare';
import { evaluate } from '@/lib/validation/evaluate';
import {
  WINDOW_DAYS,
  applyArrivalHint,
  compact,
  cutReference,
  matchOrder,
  toMatchInput,
  toOrderLike,
  type MatchResult,
  type OrderLike,
} from '@/lib/validation/match';
import { validateFields } from '@/lib/validation/rules';
import { FLAG_SEVERITY, type Flag, type FlagCode } from '@/lib/validation/types';

/**
 * The decision step, run INSIDE a mutate() callback (extraction and office edits). It only READS through ctx.tx; every write goes through the returned
 * plan parts, so the kernel stays the single writer. No network, no model call in here.
 *
 *   validate -> match (or clerk-chosen order) -> compare -> calibrate -> duplicate check -> evaluate
 *
 * Approval (SPEC 24.15, user decision 2026-12-01). At the FIRST reading of a record (reason
 * 'extracted') the system approves it when the document matches exactly one DSV order with a match
 * confidence of at least env AUTO_APPROVE_MIN_MATCH (default 0.8) and no hard-stop flag is set
 * (lib/validation/auto-approve.ts). The kernel re-checks that rule before it accepts the plan.
 * Everything else is left in NEEDS_REVIEW for a clerk. An office edit or a manual order link never
 * approves: a person touched it, a person approves it. A decision is sticky (T-01-43): a REJECT is
 * never touched, and an approval, by a clerk or by the system, is only kept while the data it
 * covered is unchanged. When a stored field value changes, the order link or match changes, or a
 * blocking flag (for a system approval: any hard-stop flag) appears, an APPROVED record is reopened
 * to NEEDS_REVIEW with a `reopened` event and `cmr.needs_review` (SPEC 24.9).
 */

export type DecideInput = {
  /** Version data to evaluate: the extraction result, or the edited/confirmed data. */
  data: CmrFields;
  parseStatus: 'ok' | 'partial';
  /** Why we are evaluating: extraction or an office edit. */
  reason: VersionReason;
  /** An order a clerk picked by hand: counts as MATCHED (never exactRef). */
  manualOrderId?: string;
  /** Override; by default read from data.meta. */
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
  flags: Flag[];
  match: MatchResult;
  /** Set when this decision approves the record by the automatic rule; the caller puts it into the plan. */
  autoApproval?: AutoApprovalClaim;
};

const DAY_MS = 86_400_000;

/**
 * Did a stored field VALUE change between the current version and the data being evaluated?
 * Confidence or source changes alone (calibration, a clerk retyping the same value) do not count.
 * An unreadable or missing current version counts as changed: when in doubt, a clerk looks again.
 */
function valuesChanged(current: unknown, next: CmrFields): boolean {
  const parsed = cmrFieldsSchema.safeParse(current);
  if (!parsed.success) return true;
  return versionDiff(parsed.data, next).some((d) => d.kind === 'value');
}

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
  // The exact reference is looked up with the SAME normalisation as matchOrder (compact: upper case
  // letters and digits only), so DSV-1, DSV 1 and dsv1 find the same order at any date (WR-07). The
  // Order table is small, so the expression needs no index.
  const refKey = compact(printed);
  // The order an arrival (gate QR code) pre-linked to this capture is looked up the same way (SPEC 24.12).
  const hintKey = compact(arrivalOrderRef(record.meta));
  const refKeys = [...new Set([refKey, hintKey].filter((k) => k !== ''))];
  const exactIds = refKeys.length
    ? (
        await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "Order"
          WHERE regexp_replace(upper("dsvOrderId"), '[^A-Z0-9]+', '', 'g') = ANY(${refKeys}::text[])`
      ).map((r) => r.id)
    : [];
  const rows = await tx.order.findMany({
    where: {
      OR: [
        { plannedPickupDate: { gte: from, lte: to } },
        ...(exactIds.length > 0 ? [{ id: { in: exactIds } }] : []),
        ...(input.manualOrderId ? [{ id: input.manualOrderId }] : []),
      ],
    },
    orderBy: { dsvOrderId: 'asc' },
  });
  const orders: OrderLike[] = rows.map((r) => toOrderLike(r));

  // 3. match
  const manual = input.manualOrderId ? orders.find((o) => o.id === input.manualOrderId) : undefined;
  const hintOrder = hintKey ? orders.find((o) => compact(o.dsvOrderId) === hintKey) : undefined;
  let match: MatchResult;
  // Who named the order: the document alone, the arrival's QR link, or a clerk (see MatchBasis).
  let basis: MatchBasis = 'document';
  if (manual) {
    match = {
      status: 'MATCHED',
      score: 1,
      exactRef: false,
      orderId: manual.id,
      candidates: [{ orderId: manual.id, dsvOrderId: manual.dsvOrderId, score: 1 }],
    };
    basis = 'clerk';
  } else {
    const documentMatch = matchOrder(toMatchInput(validated.data), orders, {
      captureDate: record.capturedAt,
      refPattern: pattern,
    });
    match = applyArrivalHint(documentMatch, hintOrder);
    if (match !== documentMatch) basis = 'arrival';
  }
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

  // 6. flags
  const result = evaluate({
    data,
    ruleIssues: validated.issues,
    compareIssues,
    match: { status: match.status, exactRef: match.exactRef, orderId: match.orderId },
    moment: record.captureMoment ?? 'DELIVERY_POD',
    parseStatus: input.parseStatus,
    documentType: input.documentType ?? data.meta.documentType.value ?? 'unknown',
    duplicateOf,
    qualityOverrides: overridesOf(record.meta),
    userConfirmedPaths: input.userConfirmedPaths ?? [],
    config: { confirmThreshold: env.CONFIRM_THRESHOLD },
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

  // 7b. automatic approval (SPEC 24.15): only at the first reading, only on a document match.
  const autoDecision = decideAutoApproval({
    match,
    basis,
    flagCodes: projection.flagCodes ?? [],
    threshold: env.AUTO_APPROVE_MIN_MATCH,
  });
  const autoApprove = input.reason === 'extracted' && record.reviewStatus === 'PROCESSING' && autoDecision.approve;

  const webhooks: { event: string; data: unknown }[] = [];
  let claim: AutoApprovalClaim | undefined;
  const hook = (event: string, status: 'NEEDS_REVIEW') =>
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

  // An APPROVAL (a clerk's or the system's) describes the data and the order link it was given on.
  // When one of those changes, or a blocking flag shows up, the approval no longer holds (SPEC
  // 24.9): the record goes back to NEEDS_REVIEW and a clerk approves again. For a system approval
  // every hard-stop flag counts as blocking (SPEC 24.15). A REJECT stays, and so does an approval
  // that only gets its flags refreshed (no value changed, same order, no blocking flag).
  const approvedBy = record.reviewStatus === 'APPROVED' ? record.decidedBy : null;
  const blockingCodes =
    approvedBy === 'system'
      ? hardStopsIn(projection.flagCodes ?? [])
      : (projection.flagCodes ?? []).filter((c) => FLAG_SEVERITY[c as FlagCode] === 'block');
  const reopenReasons: string[] = [];
  if (approvedBy === 'office' || approvedBy === 'system') {
    if (valuesChanged(ctx.current?.data, input.data)) reopenReasons.push('data_changed');
    if (record.orderId !== match.orderId || record.matchStatus !== match.status) reopenReasons.push('order_changed');
    if (blockingCodes.length > 0) reopenReasons.push('blocking_flag');
  }
  const reopen = reopenReasons.length > 0;

  if ((record.decidedBy === 'office' || approvedBy === 'system') && !reopen) {
    // Sticky decision: flags and match data refresh, the decision stays.
  } else if (autoApprove) {
    // SPEC 24.15: the system approves. Same transaction: `approved` event (hash-chained, recorded
    // under the system actor), projection, cmr.approved. The kernel re-checks the rule.
    projection.reviewStatus = 'APPROVED';
    projection.decidedBy = 'system';
    projection.decidedAt = ctx.now;
    projection.rejectReason = null;
    events.push({
      type: 'approved',
      payload: {
        by: 'system',
        rule: 'match_confidence',
        matchScore: autoDecision.confidence,
        threshold: autoDecision.threshold,
        exactRef: match.exactRef,
        orderId: match.orderId,
        flagCodes: projection.flagCodes ?? [],
      },
      asSystem: true,
    });
    webhooks.push({
      event: 'cmr.approved',
      data: {
        cmrId: record.id,
        publicId: record.publicId,
        reviewStatus: 'APPROVED',
        decidedBy: 'system',
        decidedAt: ctx.now.toISOString(),
        matchScore: autoDecision.confidence,
      },
    });
    claim = { rule: 'match_confidence', matchScore: autoDecision.confidence, threshold: autoDecision.threshold };
  } else {
    projection.reviewStatus = 'NEEDS_REVIEW';
    projection.decidedBy = null;
    projection.decidedAt = null;
    if (reopen) {
      events.push({
        type: 'reopened',
        payload: {
          reasons: reopenReasons,
          blockingCodes,
          previousDecision: 'APPROVED',
          previousDecidedBy: approvedBy,
          previousDecidedAt: record.decidedAt ? record.decidedAt.toISOString() : null,
          trigger: input.reason,
        },
      });
    } else if (record.reviewStatus === 'APPROVED') {
      // Only legacy approvals without a decider get here: revert them.
      events.push({
        type: 'flag_added',
        payload: {
          reason: 'system_approval_reverted',
          codes: projection.flagCodes ?? [],
          trigger: input.reason,
        },
        asSystem: true,
      });
    }
    if (record.reviewStatus !== 'NEEDS_REVIEW') hook('cmr.needs_review', 'NEEDS_REVIEW');
  }

  // cmr.flagged (D-22, SPEC 24.11): a re-evaluation after the first reading added at least one warn
  // or block code. Not for the initial extraction, not for a failed one (that path never runs here),
  // and not in the mutation that reopens an approval (that one already sends cmr.needs_review).
  if (input.reason !== 'extracted' && !reopen && record.pipelineState === 'DONE') {
    const known = new Set(record.flagCodes);
    const newFlags = (projection.flagCodes ?? [])
      .filter((c) => !known.has(c))
      .map((c) => ({ code: c, severity: FLAG_SEVERITY[c as FlagCode] }))
      .filter((f) => f.severity === 'warn' || f.severity === 'block');
    if (newFlags.length > 0) {
      webhooks.push({
        event: 'cmr.flagged',
        data: {
          reviewStatus: projection.reviewStatus ?? record.reviewStatus,
          stage: record.stage,
          orderId: match.orderId,
          flags: result.flags,
          newFlags,
        },
      });
    }
  }

  return {
    data,
    events,
    projection,
    webhooks,
    flags: result.flags,
    match,
    ...(claim ? { autoApproval: claim } : {}),
  };
}
