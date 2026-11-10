/**
 * Webhook event catalogue and the common payload base (FR-API-03, FR-X-02). Pure.
 * `buildEventBase` is an allow-list: nothing else from a record (meta, names, contacts, extraction,
 * tokens) can reach DSV systems through it (T-02-08).
 */
import type { CaptureMoment, Origin, ReviewStatus, Stage, PipelineState } from '@/generated/prisma/enums';
import { podComplete, type PodStatusValue } from '@/lib/cmr/pod';

/** Events the system emits today (D-11). */
export const FIRING_EVENT_TYPES = [
  'cmr.captured',
  'cmr.extracted',
  'cmr.needs_review',
  'cmr.flagged',
  'cmr.approved',
  'cmr.rejected',
] as const;

/** Listed in the OpenAPI document only; they fire from Phase 3. */
export const RESERVED_EVENT_TYPES = ['cmr.issued', 'cmr.delivered'] as const;

export const EVENT_TYPES = [...FIRING_EVENT_TYPES, ...RESERVED_EVENT_TYPES] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export function isEventType(v: string): v is EventType {
  return (EVENT_TYPES as readonly string[]).includes(v);
}

export type EventBaseInput = {
  record: {
    id: string;
    publicId: string;
    reviewStatus: ReviewStatus;
    stage: Stage;
    orderId: string | null;
    origin: Origin;
    captureMoment: CaptureMoment | null;
    pipelineState: PipelineState;
    flagCodes: string[];
    headSeq: number;
    headHash: string;
  };
  order: { dsvOrderId: string; podStatus: PodStatusValue } | null;
};

export type EventBase = {
  cmrId: string;
  publicId: string;
  reviewStatus: ReviewStatus;
  stage: Stage;
  orderId: string | null;
  dsvOrderId: string | null;
  origin: Origin;
  captureMoment: CaptureMoment | null;
  podStatus: PodStatusValue | null;
  podComplete: boolean;
  flagCodes: string[];
  headSeq: number;
  headHash: string;
};

export function buildEventBase({ record, order }: EventBaseInput): EventBase {
  return {
    cmrId: record.id,
    publicId: record.publicId,
    reviewStatus: record.reviewStatus,
    stage: record.stage,
    orderId: record.orderId,
    dsvOrderId: order ? order.dsvOrderId : null,
    origin: record.origin,
    captureMoment: record.captureMoment,
    podStatus: order ? order.podStatus : null,
    podComplete: podComplete(record),
    flagCodes: [...record.flagCodes],
    headSeq: record.headSeq,
    headHash: record.headHash,
  };
}
