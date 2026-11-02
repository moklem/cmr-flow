import { describe, expect, it } from 'vitest';
import { canonicalJson, dataHash, sha256Hex, toPlainJson } from '@/lib/audit/canonical';
import { GENESIS, hashEvent } from '@/lib/audit/hash';
import type { EventHashInput } from '@/lib/audit/types';

describe('canonicalJson (FR-T-01)', () => {
  it('is independent of key order and keeps unicode and nulls', () => {
    const a = canonicalJson({ b: 1, a: { d: null, c: 'Łódź' } });
    const b = canonicalJson({ a: { c: 'Łódź', d: null }, b: 1 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":{"c":"Łódź","d":null},"b":1}');
  });

  it('handles umlauts the same regardless of key order', () => {
    expect(canonicalJson({ name: 'Müller', n: 2 })).toBe(canonicalJson({ n: 2, name: 'Müller' }));
  });

  it('drops undefined keys and converts Date to an ISO string', () => {
    const plain = toPlainJson({ a: undefined, d: new Date('2026-11-02T10:00:00.123Z'), k: 1 });
    expect(plain).toEqual({ d: '2026-11-02T10:00:00.123Z', k: 1 });
  });

  it('serializes numbers like ECMAScript', () => {
    expect(canonicalJson(0.85)).toBe('0.85');
    expect(canonicalJson(1e21)).toBe('1e+21');
    expect(canonicalJson([1, 2.5])).toBe('[1,2.5]');
  });

  it('throws on BigInt instead of hashing something lossy', () => {
    expect(() => toPlainJson({ a: BigInt(1) })).toThrow();
  });
});

describe('dataHash / sha256Hex', () => {
  it('dataHash(x) equals sha256Hex(canonicalJson(x)) and is 64 lowercase hex chars', () => {
    const x = { z: [1, 2], a: 'Łódź' };
    expect(dataHash(x)).toBe(sha256Hex(canonicalJson(x)));
    expect(dataHash(x)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('hashes bytes and strings consistently', () => {
    expect(sha256Hex('abc')).toBe(sha256Hex(new TextEncoder().encode('abc')));
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('hashEvent', () => {
  const base: EventHashInput = {
    v: 1,
    cmrId: 'cmr_1',
    seq: 1,
    type: 'received',
    actor: { ref: 'actor_1', kind: 'field_user' },
    payload: { files: 2 },
    at: '2026-11-02T10:00:00.123Z',
    prevHash: GENESIS,
  };

  it('GENESIS is the string "GENESIS"', () => {
    expect(GENESIS).toBe('GENESIS');
  });

  it('is deterministic', () => {
    expect(hashEvent(base)).toEqual(hashEvent({ ...base }));
    expect(hashEvent(base).hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is independent of payload key order', () => {
    const a = hashEvent({ ...base, payload: { x: 1, y: 2 } });
    const b = hashEvent({ ...base, payload: { y: 2, x: 1 } });
    expect(a.hash).toBe(b.hash);
  });

  const variants: Array<[string, Partial<EventHashInput>]> = [
    ['cmrId', { cmrId: 'cmr_2' }],
    ['seq', { seq: 2 }],
    ['type', { type: 'other' }],
    ['actor.ref', { actor: { ref: 'actor_2', kind: 'field_user' } }],
    ['actor.kind', { actor: { ref: 'actor_1', kind: 'office_user' } }],
    ['payload', { payload: { files: 3 } }],
    ['at', { at: '2026-11-02T10:00:00.124Z' }],
    ['prevHash', { prevHash: 'a'.repeat(64) }],
  ];
  it.each(variants)('changing %s changes the hash', (_name, change) => {
    expect(hashEvent({ ...base, ...change }).hash).not.toBe(hashEvent(base).hash);
  });

  it('changing v changes the hash', () => {
    const other = { ...base, v: 2 } as unknown as EventHashInput;
    expect(hashEvent(other).hash).not.toBe(hashEvent(base).hash);
  });

  it('rejects an at string without milliseconds or with a DB-style offset', () => {
    expect(() => hashEvent({ ...base, at: '2026-11-02T10:00:00Z' })).toThrow();
    expect(() => hashEvent({ ...base, at: '2026-11-02T10:00:00.123456Z' })).toThrow();
    expect(() => hashEvent({ ...base, at: '2026-11-02T10:00:00.123+01:00' })).toThrow();
  });
});
