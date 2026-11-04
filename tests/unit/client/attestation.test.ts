import { describe, expect, it } from 'vitest';
import {
  EMPTY_SIGNATURE,
  allPagesConfirmed,
  buildAttestation,
  canSend,
  effectiveSignature,
  hasAttestation,
  pagesKey,
  signatureTextKey,
} from '@/lib/client/attestation';
import type { CaptureMeta } from '@/lib/client/types';

const AT = '2026-11-04T10:00:00.000Z';
/** Pages whose photo check was ticked (a time) or not (null). */
const p = (...ids: string[]) => ids.map((id) => ({ id, qualityConfirmedAt: AT as string | null }));
const sigFor = (ids: string[], at: string | null = AT) => ({ ticked: true, pagesKey: pagesKey(p(...ids)), at });

describe('pagesKey', () => {
  it('joins ids in order', () => {
    expect(pagesKey(p('a', 'b'))).toBe('a|b');
    expect(pagesKey(p('b', 'a'))).not.toBe(pagesKey(p('a', 'b')));
    expect(pagesKey([])).toBe('');
  });
});

describe('effectiveSignature', () => {
  it('is true only for the pages that were ticked', () => {
    expect(effectiveSignature(sigFor(['a', 'b']), p('a', 'b'))).toBe(true);
  });
  it('resets on add, remove, reorder and restore', () => {
    const s = sigFor(['a', 'b']);
    expect(effectiveSignature(s, p('a', 'b', 'c'))).toBe(false);
    expect(effectiveSignature(s, p('a'))).toBe(false);
    expect(effectiveSignature(s, p('b', 'a'))).toBe(false);
  });
  it('is false for an unticked or empty signature', () => {
    expect(effectiveSignature(EMPTY_SIGNATURE, p('a'))).toBe(false);
    expect(effectiveSignature({ ticked: false, pagesKey: 'a', at: null }, p('a'))).toBe(false);
  });
});

describe('allPagesConfirmed', () => {
  it('is false for no pages', () => {
    expect(allPagesConfirmed([])).toBe(false);
  });
  it('is false when any page has no photo check tick', () => {
    expect(allPagesConfirmed([...p('a'), { id: 'b', qualityConfirmedAt: null }])).toBe(false);
  });
  it('is true when every page has one', () => {
    expect(allPagesConfirmed(p('a', 'b', 'c'))).toBe(true);
  });
});

describe('canSend', () => {
  it('is false for 0 pages even when ticked', () => {
    expect(canSend([], { ticked: true, pagesKey: '', at: 'x' })).toBe(false);
  });
  it('is false until the signature is ticked for exactly these pages', () => {
    expect(canSend(p('a'), EMPTY_SIGNATURE)).toBe(false);
    expect(canSend(p('a', 'b'), sigFor(['a']))).toBe(false);
  });
  it('is false when the signature is ticked but one photo check is missing', () => {
    const pages = [...p('a'), { id: 'b', qualityConfirmedAt: null }];
    expect(canSend(pages, sigFor(['a', 'b']))).toBe(false);
  });
  it('is true for 1-4 confirmed pages with a matching signature tick', () => {
    for (const ids of [['a'], ['a', 'b'], ['a', 'b', 'c', 'd']]) {
      expect(canSend(p(...ids), sigFor(ids))).toBe(true);
    }
  });
});

describe('buildAttestation', () => {
  it('returns null whenever Send is not allowed', () => {
    expect(buildAttestation('delivery_pod', p('a'), EMPTY_SIGNATURE, AT)).toBeNull();
    expect(buildAttestation('delivery_pod', [], sigFor([]), AT)).toBeNull();
    expect(buildAttestation('delivery_pod', [{ id: 'a', qualityConfirmedAt: null }], sigFor(['a']), AT)).toBeNull();
  });
  it('returns exactly the claim, with the time of the signature tick', () => {
    expect(buildAttestation('delivery_pod', p('a'), sigFor(['a'], '2026-11-04T09:59:00.000Z'), AT)).toEqual({
      qualityOk: true,
      signed: true,
      moment: 'delivery_pod',
      at: '2026-11-04T09:59:00.000Z',
    });
  });
  it('falls back to the send time when the tick has no time', () => {
    expect(buildAttestation('pickup', p('a'), sigFor(['a'], null), AT)?.at).toBe(AT);
  });
});

describe('hasAttestation', () => {
  const legacy: CaptureMeta = {
    captureToken: 't',
    moment: 'delivery_pod',
    actorName: 'x',
    deviceId: 'd',
    locale: 'en',
    qualityOverrides: [],
  };
  it('is false for legacy meta and for a flag that is not true', () => {
    expect(hasAttestation(legacy)).toBe(false);
    expect(hasAttestation({ attestation: { qualityOk: true, signed: false } })).toBe(false);
    expect(hasAttestation({ attestation: { qualityOk: false, signed: true } })).toBe(false);
  });
  it('is true for a built attestation', () => {
    const claim = buildAttestation('pickup', p('a'), sigFor(['a']), AT);
    expect(hasAttestation({ ...legacy, attestation: claim ?? undefined })).toBe(true);
  });
});

describe('signatureTextKey', () => {
  it('picks the delivery text for delivery_pod and the pickup text otherwise', () => {
    expect(signatureTextKey('delivery_pod')).toBe('signDelivery');
    expect(signatureTextKey('pickup')).toBe('signPickup');
    expect(signatureTextKey('terminal_arrival')).toBe('signPickup');
  });
});
