import { describe, expect, it } from 'vitest';
import {
  EMPTY_TICK,
  buildAttestation,
  canSend,
  confirmTextKey,
  effectiveTick,
  hasAttestation,
  pagesKey,
} from '@/lib/client/attestation';
import type { CaptureMeta } from '@/lib/client/types';

const p = (...ids: string[]) => ids.map((id) => ({ id }));
const tickFor = (ids: string[]) => ({ ticked: true, pagesKey: pagesKey(p(...ids)), at: '2026-11-04T10:00:00.000Z' });

describe('pagesKey', () => {
  it('joins ids in order', () => {
    expect(pagesKey(p('a', 'b'))).toBe('a|b');
    expect(pagesKey(p('b', 'a'))).not.toBe(pagesKey(p('a', 'b')));
    expect(pagesKey([])).toBe('');
  });
});

describe('effectiveTick', () => {
  it('is true only for the pages that were ticked', () => {
    expect(effectiveTick(tickFor(['a', 'b']), p('a', 'b'))).toBe(true);
  });
  it('resets on add, remove, reorder and restore', () => {
    const t = tickFor(['a', 'b']);
    expect(effectiveTick(t, p('a', 'b', 'c'))).toBe(false);
    expect(effectiveTick(t, p('a'))).toBe(false);
    expect(effectiveTick(t, p('b', 'a'))).toBe(false);
  });
  it('is false for an unticked or empty tick', () => {
    expect(effectiveTick(EMPTY_TICK, p('a'))).toBe(false);
    expect(effectiveTick({ ticked: false, pagesKey: 'a', at: null }, p('a'))).toBe(false);
  });
});

describe('canSend', () => {
  it('is false for 0 pages even when ticked', () => {
    expect(canSend([], { ticked: true, pagesKey: '', at: 'x' })).toBe(false);
  });
  it('is false until ticked for exactly these pages', () => {
    expect(canSend(p('a'), EMPTY_TICK)).toBe(false);
    expect(canSend(p('a', 'b'), tickFor(['a']))).toBe(false);
  });
  it('is true for 1-4 pages ticked for these pages', () => {
    for (const ids of [['a'], ['a', 'b'], ['a', 'b', 'c', 'd']]) {
      expect(canSend(p(...ids), tickFor(ids))).toBe(true);
    }
  });
});

describe('buildAttestation', () => {
  it('one tick sets both flags', () => {
    expect(buildAttestation('delivery_pod', '2026-11-04T10:00:00.000Z')).toEqual({
      qualityOk: true,
      signed: true,
      moment: 'delivery_pod',
      at: '2026-11-04T10:00:00.000Z',
    });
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
    expect(hasAttestation({ ...legacy, attestation: buildAttestation('pickup', '2026-11-04T10:00:00.000Z') })).toBe(
      true,
    );
  });
});

describe('confirmTextKey', () => {
  it('picks the delivery text for delivery_pod and the pickup text otherwise', () => {
    expect(confirmTextKey('delivery_pod')).toBe('attestConfirmDelivery');
    expect(confirmTextKey('pickup')).toBe('attestConfirmPickup');
    expect(confirmTextKey('terminal_arrival')).toBe('attestConfirmPickup');
  });
});
