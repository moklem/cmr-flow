/**
 * Pure gate logic for the driver's two confirmations before Send (SPEC 24.6, which replaces the
 * single tick of 24.5):
 *  - per photo, on the photo check screen: "my photo meets the requirements" (qualityConfirmedAt),
 *  - once, on the pages and signature screen: "the CMR is signed" for the chosen moment.
 * The signature tick belongs to exactly the pages it was given for: any change to the page list
 * (add, remove, reorder, undo-restore) silently invalidates it. A claim, never evidence.
 */
import type { AttestationClaim, CaptureMeta } from '@/lib/client/types';

export type SignatureTick = {
  ticked: boolean;
  /** pagesKey of the pages that were on screen when the box was ticked. */
  pagesKey: string;
  /** ISO time of the tick. */
  at: string | null;
};

export const EMPTY_SIGNATURE: SignatureTick = { ticked: false, pagesKey: '', at: null };

type IdOnly = { id: string };
type Confirmable = IdOnly & { qualityConfirmedAt: string | null };

/** Identity of the page list including order. */
export function pagesKey(pages: readonly IdOnly[]): string {
  return pages.map((p) => p.id).join('|');
}

/** The signature tick as the UI must read it: true only while the pages are the ones that were ticked. */
export function effectiveSignature(sig: SignatureTick, pages: readonly IdOnly[]): boolean {
  return sig.ticked && sig.pagesKey === pagesKey(pages);
}

/** Every page was confirmed on the photo check screen (false for no pages). */
export function allPagesConfirmed(pages: readonly { qualityConfirmedAt: string | null }[]): boolean {
  return pages.length > 0 && pages.every((p) => p.qualityConfirmedAt !== null);
}

/** Send needs every photo confirmed AND the signature tick for exactly these pages. */
export function canSend(pages: readonly Confirmable[], sig: SignatureTick): boolean {
  return allPagesConfirmed(pages) && effectiveSignature(sig, pages);
}

/** The claim sent to the server; null while Send is not allowed. `at` is the time of the signature tick. */
export function buildAttestation(
  moment: CaptureMeta['moment'],
  pages: readonly Confirmable[],
  sig: SignatureTick,
  nowIso: string,
): AttestationClaim | null {
  if (!canSend(pages, sig)) return null;
  return { qualityOk: true, signed: true, moment, at: sig.at ?? nowIso };
}

/** False for queue entries written by an app version that had no attestation step. */
export function hasAttestation(meta: { attestation?: { qualityOk?: unknown; signed?: unknown } | null }): boolean {
  return meta.attestation?.qualityOk === true && meta.attestation?.signed === true;
}

/** Message key (namespace field) of the signature checkbox label for the chosen moment. */
export function signatureTextKey(moment: CaptureMeta['moment']): 'signDelivery' | 'signPickup' {
  return moment === 'delivery_pod' ? 'signDelivery' : 'signPickup';
}
