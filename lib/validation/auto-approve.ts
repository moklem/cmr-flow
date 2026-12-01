import { FLAG_SEVERITY, type FlagCode } from './types';

// SPEC 24.15: automatic approval by the system. Pure and deterministic: no database, no clock, no
// environment read (the caller passes the threshold). Used by decideInTx to decide, and by the
// mutation kernel to re-check before it lets a non-office actor write an approval.

/** Default minimum match confidence for automatic approval (user decision 2026-12-01). */
export const AUTO_APPROVE_MIN_MATCH_DEFAULT = 0.8;

/**
 * Flags that always send a record to a human, whatever the match confidence. These are the four
 * `block` flags (POD_INCOMPLETE, ORDER_UNMATCHED, EXTRACTION_FAILED, NOT_A_CMR, derived from
 * FLAG_SEVERITY below) plus three `warn` flags that would make an approval wrong even on a perfect
 * order match: the data contradicts the order, the document is a suspected duplicate, or the
 * receiver noted reservations at delivery.
 */
const EXTRA_HARD_STOPS: readonly FlagCode[] = ['DATA_MISMATCH', 'DUPLICATE_SUSPECTED', 'RESERVATIONS_DELIVERY'];

export const AUTO_APPROVE_HARD_STOPS: readonly FlagCode[] = [
  ...(Object.keys(FLAG_SEVERITY) as FlagCode[]).filter((c) => FLAG_SEVERITY[c] === 'block'),
  ...EXTRA_HARD_STOPS,
];

const HARD_STOP_SET: ReadonlySet<string> = new Set(AUTO_APPROVE_HARD_STOPS);

/** The hard-stop codes among the given flag codes (unknown codes are ignored), in input order, unique. */
export function hardStopsIn(flagCodes: readonly string[]): FlagCode[] {
  return [...new Set(flagCodes.filter((c) => HARD_STOP_SET.has(c)))] as FlagCode[];
}

/**
 * How the order link came about. Only a link the DOCUMENT itself produced (printed reference or the
 * weighted field score) expresses "how sure the match is"; a link picked by a clerk or pre-set by an
 * arrival QR code does not, so those never approve automatically.
 */
export type MatchBasis = 'document' | 'arrival' | 'clerk';

export type AutoApprovalInput = {
  match: { status: 'MATCHED' | 'SUGGESTED' | 'UNMATCHED'; score: number; orderId: string | null };
  basis: MatchBasis;
  flagCodes: readonly string[];
  /** Minimum match confidence, 0 to 1. A value above 1 switches automatic approval off. */
  threshold: number;
};

export type AutoApprovalDecision = {
  approve: boolean;
  /** The match confidence that was tested (see matchConfidence). */
  confidence: number;
  threshold: number;
  /** Hard-stop flags that blocked it (empty when none). */
  blockedBy: FlagCode[];
  /** Why it did not approve, for logs and tests; null when it approves. */
  reason: 'disabled' | 'not_document_match' | 'not_matched' | 'below_threshold' | 'hard_stop' | null;
};

/**
 * Match confidence: the order matching score (FR-B-14: 1 for an exact printed reference, otherwise
 * the weighted field agreement of consignee 0.4, delivery 0.2, plates 0.2, sender 0.1, quantities
 * 0.1, and MATCHED already requires a 0.15 gap to the runner-up) when the extraction is matched to
 * exactly one DSV order; 0 for a suggestion, no match, or no order.
 */
export function matchConfidence(match: AutoApprovalInput['match']): number {
  return match.status === 'MATCHED' && match.orderId !== null ? match.score : 0;
}

/** Floating point safe comparison (scores are rounded to 3 digits by the matcher). */
const EPS = 1e-9;

export function decideAutoApproval(input: AutoApprovalInput): AutoApprovalDecision {
  const confidence = matchConfidence(input.match);
  const blockedBy = hardStopsIn(input.flagCodes);
  const out = (approve: boolean, reason: AutoApprovalDecision['reason']): AutoApprovalDecision => ({
    approve,
    confidence,
    threshold: input.threshold,
    blockedBy,
    reason,
  });
  if (!(input.threshold <= 1)) return out(false, 'disabled');
  if (input.basis !== 'document') return out(false, 'not_document_match');
  if (input.match.status !== 'MATCHED' || input.match.orderId === null) return out(false, 'not_matched');
  if (confidence < input.threshold - EPS) return out(false, 'below_threshold');
  if (blockedBy.length > 0) return out(false, 'hard_stop');
  return out(true, null);
}
