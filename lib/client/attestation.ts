/**
 * Pure gate logic for the driver's single confirmation before Send (SPEC 24.5). One tick covers
 * "photo readable and complete" and "CMR signed for the chosen moment". The tick belongs to exactly
 * the pages it was given for: any change to the page list silently invalidates it.
 */
import type { AttestationClaim, CaptureMeta } from '@/lib/client/types';

export type AttestationTick = {
  ticked: boolean;
  /** pagesKey of the pages that were on screen when the box was ticked. */
  pagesKey: string;
  /** ISO time of the tick. */
  at: string | null;
};

export const EMPTY_TICK: AttestationTick = { ticked: false, pagesKey: '', at: null };

/** Identity of the page list including order. */
export function pagesKey(pages: readonly { id: string }[]): string {
  return pages.map((p) => p.id).join('|');
}

/** The tick as the UI must read it: true only while the pages are the ones that were ticked for. */
export function effectiveTick(tick: AttestationTick, pages: readonly { id: string }[]): boolean {
  return tick.ticked && tick.pagesKey === pagesKey(pages);
}

export function canSend(pages: readonly { id: string }[], tick: AttestationTick): boolean {
  return pages.length > 0 && effectiveTick(tick, pages);
}

/** One tick sets both flags. */
export function buildAttestation(moment: CaptureMeta['moment'], at: string): AttestationClaim {
  return { qualityOk: true, signed: true, moment, at };
}

/** False for queue entries written by an app version that had no attestation step. */
export function hasAttestation(meta: { attestation?: { qualityOk?: unknown; signed?: unknown } | null }): boolean {
  return meta.attestation?.qualityOk === true && meta.attestation?.signed === true;
}

/** Message key (namespace field) of the checkbox label for the chosen moment. */
export function confirmTextKey(moment: CaptureMeta['moment']): 'attestConfirmDelivery' | 'attestConfirmPickup' {
  return moment === 'delivery_pod' ? 'attestConfirmDelivery' : 'attestConfirmPickup';
}
