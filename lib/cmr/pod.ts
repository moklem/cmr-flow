/**
 * Order-level proof-of-delivery status (FR-X-02, SPEC 24.2). Pure: no db imports, so the rule that
 * DSV invoicing relies on is unit-testable and cannot drift from the kernel (T-02-09).
 *
 * Only a delivery proof counts. A PICKUP capture never changes the result in any state.
 */
import type { CaptureMoment, PipelineState, ReviewStatus, Stage } from '@/generated/prisma/enums';
import { FLAG_SEVERITY, type FlagCode } from '@/lib/validation/types';

export type PodRecord = {
  captureMoment: CaptureMoment | null;
  stage: Stage;
  reviewStatus: ReviewStatus;
  pipelineState: PipelineState;
  flagCodes: string[];
};

export type PodStatusValue = 'NONE' | 'CAPTURED' | 'APPROVED';

/** A delivery proof is a delivery-moment capture, or a digital record that reached DELIVERED. */
export function isDeliveryProof(r: Pick<PodRecord, 'captureMoment' | 'stage'>): boolean {
  return r.captureMoment === 'DELIVERY_POD' || r.stage === 'DELIVERED';
}

export function hasBlockingFlag(codes: readonly string[]): boolean {
  return codes.some((c) => FLAG_SEVERITY[c as FlagCode] === 'block');
}

/** True only for a fully read delivery proof whose box 24 is not flagged incomplete. */
export function podComplete(r: PodRecord): boolean {
  return isDeliveryProof(r) && r.pipelineState === 'DONE' && !r.flagCodes.includes('POD_INCOMPLETE');
}

const RANK: Record<PodStatusValue, number> = { NONE: 0, CAPTURED: 1, APPROVED: 2 };

function statusOf(r: PodRecord): PodStatusValue {
  if (!isDeliveryProof(r)) return 'NONE';
  if (r.reviewStatus === 'REJECTED') return 'NONE';
  if (r.reviewStatus === 'APPROVED' && !hasBlockingFlag(r.flagCodes)) return 'APPROVED';
  return 'CAPTURED';
}

/** The best status over all records linked to one order (APPROVED over CAPTURED over NONE). */
export function derivePodStatus(records: readonly PodRecord[]): PodStatusValue {
  let best: PodStatusValue = 'NONE';
  for (const r of records) {
    const s = statusOf(r);
    if (RANK[s] > RANK[best]) best = s;
  }
  return best;
}
