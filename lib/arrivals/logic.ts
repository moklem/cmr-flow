import type { ArrivalCreate } from '@/lib/arrivals/schema';

// Pure helpers of the arrival (one truck visit with its own QR code). No database, no env, no clock
// except through the `now` argument.

export type ArrivalState = 'active' | 'revoked' | 'expired';

type Lifetime = { expiresAt: Date | null; revokedAt: Date | null };

/** Usable while neither revoked nor expired. The expiry instant itself is already expired (same rule as capture links). */
export function isArrivalUsable(arrival: Lifetime, now: Date = new Date()): boolean {
  if (arrival.revokedAt) return false;
  if (arrival.expiresAt && arrival.expiresAt.getTime() <= now.getTime()) return false;
  return true;
}

export function arrivalState(arrival: Lifetime, now: Date = new Date()): ArrivalState {
  if (arrival.revokedAt) return 'revoked';
  return isArrivalUsable(arrival, now) ? 'active' : 'expired';
}

/** Path of the driver page. */
export function arrivalPath(token: string): string {
  return `/a/${token}`;
}

/** Public URL a QR code points at. */
export function arrivalUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${arrivalPath(token)}`;
}

export type ArrivalData = {
  dsvOrderId: string;
  terminal: string;
  gate: string | null;
  expiresAt: Date | null;
};

/** Lifetime of an arrival link when the caller gives no expiry (env ARRIVAL_LINK_DAYS overrides it, D-20). */
export const DEFAULT_ARRIVAL_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export type ArrivalBuild = { ok: true; value: ArrivalData } | { ok: false; code: 'EXPIRY_IN_PAST'; message: string };

/**
 * Turns a validated create body into what is stored: an empty gate becomes null, an expiry that
 * is not in the future is refused (a QR code that is already dead helps nobody) and a missing expiry
 * becomes now plus `defaultDays`: an arrival link never lives forever (D-20).
 */
export function buildArrival(
  input: ArrivalCreate,
  now: Date = new Date(),
  defaultDays: number = DEFAULT_ARRIVAL_DAYS,
): ArrivalBuild {
  const gate = input.gate?.trim() ? input.gate.trim() : null;
  let expiresAt = new Date(now.getTime() + defaultDays * DAY_MS);
  if (input.expiresAt) {
    expiresAt = new Date(input.expiresAt);
    if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
      return { ok: false, code: 'EXPIRY_IN_PAST', message: 'expiresAt must be in the future' };
    }
  }
  return { ok: true, value: { dsvOrderId: input.dsvOrderId.trim(), terminal: input.terminal.trim(), gate, expiresAt } };
}

/** What a record keeps of the arrival it came through (in `CmrRecord.meta.arrival`, never the token). */
export type ArrivalMeta = { dsvOrderId: string; terminal: string; gate: string | null };

export function toArrivalMeta(a: { dsvOrderId: string; terminal: string; gate: string | null }): ArrivalMeta {
  return { dsvOrderId: a.dsvOrderId, terminal: a.terminal, gate: a.gate };
}

/** The order number an arrival pre-linked to a record, read defensively from the stored meta. */
export function arrivalOrderRef(meta: unknown): string | null {
  if (typeof meta !== 'object' || meta === null) return null;
  const arrival = (meta as { arrival?: unknown }).arrival;
  if (typeof arrival !== 'object' || arrival === null) return null;
  const id = (arrival as { dsvOrderId?: unknown }).dsvOrderId;
  return typeof id === 'string' && id.trim() !== '' ? id.trim() : null;
}
