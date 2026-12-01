import type { ActorInput } from '@/lib/cmr/actors';
import type { MutationPlan } from '@/lib/cmr/kernel-types';
import { decideAutoApproval } from '@/lib/validation/auto-approve';

/**
 * Kernel guard for automatic approval (SPEC 24.15, successor of the 24.4 "no system approval"
 * guard). Pure. A plan may approve a record as the system only when ALL of these hold; the kernel
 * calls this for every approving plan of a non-office, non-API actor and throws when it says no:
 *
 *  - the actor is the system (extraction), and the record is still being read (PROCESSING),
 *  - the plan carries an `autoApproval` claim naming the configured threshold,
 *  - it appends exactly one 'approved' event, recorded as the system with `by: 'system'`,
 *  - the projection sets APPROVED, decidedBy 'system', and a document match to one order,
 *  - decideAutoApproval, re-run on the projection's own match and flag codes, says approve.
 *
 * Returns null when the plan is allowed, otherwise the reason it is not.
 */
export function autoApprovalViolation(
  plan: Pick<MutationPlan, 'events' | 'projection' | 'webhooks' | 'autoApproval'>,
  actor: Pick<ActorInput, 'kind'>,
  record: { reviewStatus: string },
  threshold: number,
): string | null {
  const claim = plan.autoApproval;
  if (!claim) return 'no automatic approval claim';
  if (actor.kind !== 'system') return 'only the system actor may approve automatically';
  if (record.reviewStatus !== 'PROCESSING') return 'automatic approval is only for the first reading of a record';
  if (claim.threshold !== threshold) return 'the claimed threshold is not the configured one';

  const approvedEvents = plan.events.filter((e) => e.type === 'approved');
  const only = approvedEvents[0];
  if (approvedEvents.length !== 1 || !only) return 'exactly one approved event is required';
  const by = (only.payload as { by?: unknown } | null)?.by;
  if (only.asSystem !== true || by !== 'system') return 'the approved event must be recorded as the system';

  const p = plan.projection;
  if (!p || p.reviewStatus !== 'APPROVED' || p.decidedBy !== 'system') {
    return 'the projection must approve with decidedBy system';
  }
  if (p.matchStatus === undefined || p.matchScore === undefined || p.matchScore === null || p.orderId === undefined) {
    return 'the projection must carry the match';
  }
  if (Math.abs(p.matchScore - claim.matchScore) > 1e-9) return 'the claimed score is not the projection score';

  const decision = decideAutoApproval({
    match: { status: p.matchStatus, score: p.matchScore, orderId: p.orderId },
    basis: 'document',
    flagCodes: p.flagCodes ?? [],
    threshold,
  });
  return decision.approve ? null : `the rule does not approve (${decision.reason})`;
}
