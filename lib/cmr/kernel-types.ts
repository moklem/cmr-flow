import type { SendOptions } from 'pg-boss';
import type { JsonValue } from '@/lib/audit/types';
import type { CmrRecord } from '@/generated/prisma/client';
import type { DecidedBy, MatchStatus, PipelineState, ReviewStatus, Stage } from '@/generated/prisma/enums';
import type { QueueName } from '@/lib/jobs/queues';
import type { TxClient } from '@/lib/storage';

export type VersionReason = 'extracted' | 'user_confirmed' | 'office_edit';

/**
 * Columns of the mutable CmrRecord projection that a mutation may set. JSON columns accept any
 * plain-JSON-able value (null clears them). The kernel applies the patch in the same update that
 * moves the chain head.
 */
export type ProjectionPatch = {
  reviewStatus?: ReviewStatus;
  pipelineState?: PipelineState;
  stage?: Stage;
  orderId?: string | null;
  matchStatus?: MatchStatus;
  matchScore?: number | null;
  matchCandidates?: unknown;
  flags?: unknown;
  flagCodes?: string[];
  consigneeName?: string | null;
  deliveryCity?: string | null;
  orderRef?: string | null;
  decidedAt?: Date | null;
  decidedBy?: DecidedBy | null;
  rejectReason?: string | null;
  extraction?: unknown;
  /** Route check result (Phase 2); null clears the column. */
  routeCheck?: unknown;
  routeVerdict?: string | null;
};

/** The locked CmrRecord row as it was when the mutation started. */
export type LockedCmr = CmrRecord;

export type MutateCtx = {
  tx: TxClient;
  record: LockedCmr;
  current: { versionNo: number; data: JsonValue } | null;
  now: Date;
};

/**
 * Claim that a plan approves a record through the automatic approval rule (SPEC 24.15). Only
 * decideInTx builds it. The kernel does not trust it: it re-checks the rule against the projection
 * (lib/cmr/auto-approve-guard.ts) before a non-office actor may approve.
 */
export type AutoApprovalClaim = {
  rule: 'match_confidence';
  /** The match confidence that was tested. */
  matchScore: number;
  /** The threshold that was applied (env AUTO_APPROVE_MIN_MATCH). */
  threshold: number;
};

/** What a mutation wants to happen. The kernel performs it atomically. */
export type MutationPlan = {
  version?: { data: unknown; reason: VersionReason };
  /**
   * `asSystem` makes the kernel record that event under the system actor, even when the mutation
   * runs on behalf of a field user (for example the revert of a legacy system approval). It never
   * lets a non-office actor approve on its own: the kernel guard in mutate() refuses that unless the
   * plan carries a valid `autoApproval` claim that passes the automatic approval rule (SPEC 24.15).
   * Only server code builds plans; it is never part of any request body (T-01-44).
   */
  events: { type: string; payload: unknown; asSystem?: true }[];
  projection?: ProjectionPatch;
  webhooks?: { event: string; data: unknown }[];
  jobs?: { queue: QueueName; data: object; options?: SendOptions }[];
  /** Set only by decideInTx when the plan approves by the automatic rule (SPEC 24.15). */
  autoApproval?: AutoApprovalClaim;
};

export type MutateResult = {
  replayed: boolean;
  noop?: boolean;
  headSeq: number;
  headHash: string;
  versionNo: number;
  /** Ids of the WebhookDelivery rows this call created; empty for replays and no-ops. */
  deliveryIds: string[];
};
