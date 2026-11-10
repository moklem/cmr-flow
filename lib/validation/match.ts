import type { CmrFields } from '@/lib/cmr/schema';
import { keyValues } from '@/lib/cmr/fields';

// FR-B-14 order matching. Pure and deterministic: no database, no clock, no environment.
// The caller loads candidate orders (exact reference plus the +-10 day window) and passes them in.

export const MATCH_MIN = 0.8;
export const MATCH_GAP = 0.15;
export const SUGGEST_MIN = 0.5;
export const WINDOW_DAYS = 10;
/** FR-B-14: at most three candidates are stored. */
export const MAX_CANDIDATES = 3;
/** Packages and weight agree when within this relative difference (FR-B-14, FR-B-15). */
export const QUANTITY_TOLERANCE = 0.05;

const WEIGHTS = { consignee: 0.4, delivery: 0.2, plate: 0.2, sender: 0.1, quantity: 0.1 } as const;
const DAY_MS = 86_400_000;

const EXTRA_FOLD: Readonly<Record<string, string>> = { ł: 'l', ß: 'ss', ø: 'o', đ: 'd', æ: 'ae', œ: 'oe' };

/** Lower case, diacritics removed, every run of non-alphanumerics collapsed to one space. */
export function normalize(s: string | null | undefined): string {
  if (!s) return '';
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[łßøđæœ]/g, (c) => EXTRA_FOLD[c] ?? c)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function trigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (const word of normalize(s).split(' ')) {
    if (!word) continue;
    const padded = `  ${word} `;
    for (let i = 0; i + 3 <= padded.length; i++) out.add(padded.slice(i, i + 3));
  }
  return out;
}

/**
 * Dice coefficient over word-padded trigrams (about what pg_trgm does, without the extension).
 * Case and diacritics insensitive; an empty side gives 0, identical strings give 1.
 */
export function trigramSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const ta = trigrams(a ?? '');
  const tb = trigrams(b ?? '');
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const g of ta) if (tb.has(g)) shared += 1;
  return (2 * shared) / (ta.size + tb.size);
}

/** Reference or plate for comparison: upper case letters and digits only. */
export function compact(s: string | null | undefined): string {
  return (s ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
}

export type OrderLike = {
  id: string;
  dsvOrderId: string;
  plannedPickupDate: Date;
  consigneeName: string | null;
  senderName: string | null;
  deliveryCity: string | null;
  deliveryPostcode: string | null;
  tractorPlate: string | null;
  trailerPlate: string | null;
  packagesTotal: number | null;
  weightTotalKg: number | null;
};

/** Structural view of a Prisma Order row, so this module needs no generated-client import. */
export type OrderRow = {
  id: string;
  dsvOrderId: string;
  plannedPickupDate: Date;
  consignee: unknown;
  sender: unknown;
  deliveryPlace: unknown;
  tractorPlate: string | null;
  trailerPlate: string | null;
  goods: unknown;
};

function strProp(v: unknown, key: string): string | null {
  if (typeof v !== 'object' || v === null) return null;
  const x = (v as Record<string, unknown>)[key];
  return typeof x === 'string' && x.trim() !== '' ? x : null;
}

function sumGoods(goods: unknown, key: 'packages' | 'grossWeightKg'): number | null {
  if (!Array.isArray(goods)) return null;
  let total = 0;
  let seen = false;
  for (const g of goods) {
    const n = typeof g === 'object' && g !== null ? (g as Record<string, unknown>)[key] : undefined;
    if (typeof n === 'number' && Number.isFinite(n)) {
      total += n;
      seen = true;
    }
  }
  return seen ? total : null;
}

export function toOrderLike(order: OrderRow): OrderLike {
  return {
    id: order.id,
    dsvOrderId: order.dsvOrderId,
    plannedPickupDate: order.plannedPickupDate,
    consigneeName: strProp(order.consignee, 'name'),
    senderName: strProp(order.sender, 'name'),
    deliveryCity: strProp(order.deliveryPlace, 'city'),
    deliveryPostcode: strProp(order.deliveryPlace, 'postcode'),
    tractorPlate: order.tractorPlate,
    trailerPlate: order.trailerPlate,
    packagesTotal: sumGoods(order.goods, 'packages'),
    weightTotalKg: sumGoods(order.goods, 'grossWeightKg'),
  };
}

/** What matching needs from an extracted record. */
export type MatchInput = {
  dsvOrderRef: string | null;
  consigneeName: string | null;
  senderName: string | null;
  deliveryCity: string | null;
  deliveryPostcode: string | null;
  plates: string[];
  packagesTotal: number | null;
  weightTotalKg: number | null;
};

export function toMatchInput(data: CmrFields): MatchInput {
  const kv = keyValues(data);
  const plates = [data.otherIndications.tractorPlate.value, data.otherIndications.trailerPlate.value]
    .map((p) => compact(p))
    .filter((p) => p !== '');
  return {
    dsvOrderRef: kv.dsvOrderRef.value,
    consigneeName: kv.consigneeName.value,
    senderName: data.sender.name.value,
    deliveryCity: kv.deliveryCity.value,
    deliveryPostcode: data.delivery.place.postcode.value,
    plates,
    packagesTotal: kv.packagesTotal.value,
    weightTotalKg: kv.weightTotalKg.value,
  };
}

export type MatchCandidate = { orderId: string; dsvOrderId: string; score: number };

export type MatchResult = {
  status: 'MATCHED' | 'SUGGESTED' | 'UNMATCHED';
  /** Exact reference: 1. Otherwise the best candidate score (0 when there are no candidates). */
  score: number;
  exactRef: boolean;
  orderId: string | null;
  candidates: MatchCandidate[];
};

export function withinTolerance(actual: number | null, expected: number | null): boolean {
  if (actual === null || expected === null) return false;
  if (expected === 0) return actual === 0;
  return Math.abs(actual - expected) / Math.abs(expected) <= QUANTITY_TOLERANCE + 1e-9;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Candidate score of one order (FR-B-14 weights). */
export function scoreOrder(input: MatchInput, order: OrderLike): number {
  const consignee = trigramSimilarity(input.consigneeName, order.consigneeName);

  const postcodeEqual =
    compact(input.deliveryPostcode) !== '' && compact(input.deliveryPostcode) === compact(order.deliveryPostcode);
  const delivery = postcodeEqual ? 1 : trigramSimilarity(input.deliveryCity, order.deliveryCity);

  const orderPlates = [compact(order.tractorPlate), compact(order.trailerPlate)].filter((p) => p !== '');
  const plate = input.plates.some((p) => orderPlates.includes(p)) ? 1 : 0;

  const sender = trigramSimilarity(input.senderName, order.senderName);

  const quantity =
    (withinTolerance(input.packagesTotal, order.packagesTotal) ? 0.5 : 0) +
    (withinTolerance(input.weightTotalKg, order.weightTotalKg) ? 0.5 : 0);

  return (
    WEIGHTS.consignee * consignee +
    WEIGHTS.delivery * delivery +
    WEIGHTS.plate * plate +
    WEIGHTS.sender * sender +
    WEIGHTS.quantity * quantity
  );
}

export type MatchOptions = {
  captureDate: Date;
  /** Applied to the printed reference to cut it out of surrounding text (env DSV_ORDER_REF_REGEX). */
  refPattern?: RegExp;
};

/** The reference as printed, cut out of surrounding text when the pattern finds it. */
export function cutReference(raw: string | null | undefined, pattern?: RegExp): string {
  if (!raw) return '';
  if (pattern) {
    const m = new RegExp(pattern.source, pattern.flags.replace('g', '')).exec(raw);
    if (m) return m[0].trim();
  }
  return raw.trim();
}

function printedRef(raw: string | null, pattern: RegExp | undefined): string {
  return compact(cutReference(raw, pattern));
}

/**
 * FR-B-14: exact reference first (score 1, any date); otherwise a weighted score over the orders
 * within +-WINDOW_DAYS of the capture date. MATCHED needs MATCH_MIN and a gap of MATCH_GAP to the
 * runner-up; SUGGESTED needs SUGGEST_MIN. A scored match is never `exactRef`.
 */
export function matchOrder(input: MatchInput, orders: OrderLike[], opts: MatchOptions): MatchResult {
  const ref = printedRef(input.dsvOrderRef, opts.refPattern);
  if (ref !== '') {
    const hit = orders.find((o) => compact(o.dsvOrderId) === ref);
    if (hit) {
      return {
        status: 'MATCHED',
        score: 1,
        exactRef: true,
        orderId: hit.id,
        candidates: [{ orderId: hit.id, dsvOrderId: hit.dsvOrderId, score: 1 }],
      };
    }
  }

  const windowMs = WINDOW_DAYS * DAY_MS;
  const scored = orders
    .filter((o) => Math.abs(o.plannedPickupDate.getTime() - opts.captureDate.getTime()) <= windowMs)
    .map((o) => ({ orderId: o.id, dsvOrderId: o.dsvOrderId, score: round3(scoreOrder(input, o)) }))
    // equal scores: smaller order id first so the output is stable
    .sort((a, b) => b.score - a.score || a.dsvOrderId.localeCompare(b.dsvOrderId));

  const best = scored[0];
  if (!best || best.score < SUGGEST_MIN) {
    return { status: 'UNMATCHED', score: best?.score ?? 0, exactRef: false, orderId: null, candidates: [] };
  }
  const candidates = scored.filter((c) => c.score >= SUGGEST_MIN).slice(0, MAX_CANDIDATES);
  const gap = best.score - (scored[1]?.score ?? 0);
  if (best.score >= MATCH_MIN - 1e-9 && gap >= MATCH_GAP - 1e-9) {
    return { status: 'MATCHED', score: best.score, exactRef: false, orderId: best.orderId, candidates };
  }
  return { status: 'SUGGESTED', score: best.score, exactRef: false, orderId: null, candidates };
}

/**
 * The order an arrival (gate QR code) pre-linked to the capture (SPEC 24.12). What the document says
 * comes first: a MATCHED result stays as it is, even when it names another order. Only when the
 * document alone cannot name the order (SUGGESTED or UNMATCHED) the arrival's order is used. That link
 * is never an exact printed reference, so a clerk still approves it and the order comparison runs.
 */
export function applyArrivalHint(match: MatchResult, hint: OrderLike | undefined): MatchResult {
  if (!hint || match.status === 'MATCHED') return match;
  return {
    status: 'MATCHED',
    score: 1,
    exactRef: false,
    orderId: hint.id,
    candidates: [{ orderId: hint.id, dsvOrderId: hint.dsvOrderId, score: 1 }],
  };
}
