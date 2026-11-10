import { describe, expect, it } from 'vitest';
import { applyArrivalHint, type MatchResult, type OrderLike } from '@/lib/validation/match';

const hint: OrderLike = {
  id: 'ord-hint',
  dsvOrderId: 'DSV-RD-2026-100001',
  plannedPickupDate: new Date('2026-11-10T00:00:00Z'),
  consigneeName: null,
  senderName: null,
  deliveryCity: null,
  deliveryPostcode: null,
  tractorPlate: null,
  trailerPlate: null,
  packagesTotal: null,
  weightTotalKg: null,
};

const unmatched: MatchResult = { status: 'UNMATCHED', score: 0.2, exactRef: false, orderId: null, candidates: [] };
const suggested: MatchResult = {
  status: 'SUGGESTED',
  score: 0.7,
  exactRef: false,
  orderId: null,
  candidates: [{ orderId: 'other', dsvOrderId: 'DSV-X', score: 0.7 }],
};
const matched: MatchResult = {
  status: 'MATCHED',
  score: 1,
  exactRef: true,
  orderId: 'ord-doc',
  candidates: [{ orderId: 'ord-doc', dsvOrderId: 'DSV-DOC', score: 1 }],
};

describe('applyArrivalHint', () => {
  it('leaves the result alone without a hint order', () => {
    expect(applyArrivalHint(unmatched, undefined)).toBe(unmatched);
  });

  it('links the arrival order when the document alone found nothing', () => {
    const r = applyArrivalHint(unmatched, hint);
    expect(r).toEqual({
      status: 'MATCHED',
      score: 1,
      exactRef: false,
      orderId: 'ord-hint',
      candidates: [{ orderId: 'ord-hint', dsvOrderId: 'DSV-RD-2026-100001', score: 1 }],
    });
  });

  it('prefers the arrival order over a mere suggestion', () => {
    const r = applyArrivalHint(suggested, hint);
    expect(r.status).toBe('MATCHED');
    expect(r.orderId).toBe('ord-hint');
    expect(r.candidates).toHaveLength(1);
  });

  it('never overrides what the document itself matched, and the hint is never an exact reference', () => {
    expect(applyArrivalHint(matched, hint)).toBe(matched);
    expect(applyArrivalHint(unmatched, hint).exactRef).toBe(false);
  });
});
