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

/** What a mutation wants to happen. The kernel performs it atomically. */
export type MutationPlan = {
  version?: { data: unknown; reason: VersionReason };
  /**
   * `asSystem` makes the kernel record that event under the system actor, even when the mutation
   * runs on behalf of a field user (for example the revert of a legacy system approval). It never
   * lets a non-office actor approve: the kernel guard in mutate() refuses that (SPEC 24.4).
   * Only server code builds plans; it is never part of any request body (T-01-44).
   */
  events: { type: string; payload: unknown; asSystem?: true }[];
  projection?: ProjectionPatch;
  webhooks?: { event: string; data: unknown }[];
  jobs?: { queue: QueueName; data: object; options?: SendOptions }[];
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
