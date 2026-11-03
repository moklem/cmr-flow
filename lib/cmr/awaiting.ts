/**
 * "Awaiting phone confirmation" (SPEC 24.3, plan 01-12). The upload happens before the confirm
 * screen on purpose: the model needs the image to read it. So a paper capture shows up in the back
 * office as soon as the reading is done, while the person at the phone may still be checking the
 * key fields. That is ONE record that later gets a second version (`user_confirmed`), not a second
 * record. This marker tells the office so. It is derived (no stored state, no migration), it never
 * blocks review, and it stops showing after a grace period (the person left without confirming).
 */

/** After this long without a phone confirmation the record is treated as an ordinary review item. */
export const PHONE_CONFIRM_GRACE_MS = 30 * 60_000;

export type AwaitingInput = {
  origin: 'PAPER' | 'DIGITAL';
  pipelineState: string;
  reviewStatus: string;
  decidedBy: string | null;
  flagCodes: readonly string[];
  createdAt: Date;
  /** A version with reason `user_confirmed` exists. */
  confirmed: boolean;
};

export function isAwaitingPhoneConfirmation(r: AwaitingInput, now: Date = new Date()): boolean {
  if (r.origin !== 'PAPER' || r.confirmed) return false;
  // The phone can only confirm once the reading is DONE (a failed or unreadable capture never gets
  // the confirm screen) and not when the document is not a CMR at all.
  if (r.pipelineState !== 'DONE' || r.flagCodes.includes('NOT_A_CMR')) return false;
  // A decision by the office ends the wait; so does a rejection.
  if (r.reviewStatus !== 'NEEDS_REVIEW' && r.reviewStatus !== 'APPROVED') return false;
  if (r.decidedBy === 'office') return false;
  return now.getTime() - r.createdAt.getTime() < PHONE_CONFIRM_GRACE_MS;
}
