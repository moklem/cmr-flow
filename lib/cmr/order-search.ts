import { normalize, trigramSimilarity } from '@/lib/validation/match';

// Order search for the office order panel (FR-O-03). Pure and deterministic. The order table is
// small (seeded demo orders), so the caller loads a bounded list and this ranks it in memory.

export type SearchableOrder = {
  id: string;
  dsvOrderId: string;
  consigneeName: string | null;
  senderName: string | null;
  deliveryCity: string | null;
  plannedPickupDate: Date;
};

export const SEARCH_MIN_SCORE = 0.3;
export const SEARCH_MAX_RESULTS = 10;

/**
 * 1 when the query appears inside the text (case and diacritics ignored), otherwise the best
 * trigram similarity against the whole text or against one of its words (tolerates a typo).
 */
export function textScore(query: string, text: string | null): number {
  const q = normalize(query);
  const t = normalize(text);
  if (!q || !t) return 0;
  if (t.includes(q)) return 1;
  let best = trigramSimilarity(q, t);
  for (const word of t.split(' ')) best = Math.max(best, trigramSimilarity(q, word));
  return best;
}

export function scoreOrderSearch(query: string, o: SearchableOrder): number {
  return Math.max(
    textScore(query, o.dsvOrderId),
    textScore(query, o.consigneeName),
    textScore(query, o.senderName),
    // a city match alone is weaker than an order number or name match
    textScore(query, o.deliveryCity) * 0.8,
  );
}

/** Up to 10 orders ranked by similarity on order number, consignee, sender and city. */
export function searchOrders(query: string, orders: readonly SearchableOrder[]): (SearchableOrder & { score: number })[] {
  return orders
    .map((o) => ({ ...o, score: scoreOrderSearch(query, o) }))
    .filter((o) => o.score >= SEARCH_MIN_SCORE)
    .sort((a, b) => b.score - a.score || a.dsvOrderId.localeCompare(b.dsvOrderId))
    .slice(0, SEARCH_MAX_RESULTS);
}
