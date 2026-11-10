import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor } from '@/lib/api/v1/cursor';

const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

describe('API cursor', () => {
  it('round-trips {t, id}', () => {
    const c = { t: '2026-11-10T08:15:30.123Z', id: 'cmabc123' };
    const s = encodeCursor(c);
    expect(s).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(s)).toEqual(c);
  });

  it('returns null for garbage', () => {
    expect(decodeCursor('')).toBeNull();
    expect(decodeCursor('not a cursor!!')).toBeNull();
    expect(decodeCursor(Buffer.from('not json').toString('base64url'))).toBeNull();
    expect(decodeCursor(enc(null))).toBeNull();
    expect(decodeCursor(enc([1, 2]))).toBeNull();
  });

  it('returns null for wrong types', () => {
    expect(decodeCursor(enc({ t: 5, id: 'x' }))).toBeNull();
    expect(decodeCursor(enc({ t: '2026-11-10T00:00:00.000Z', id: 7 }))).toBeNull();
    expect(decodeCursor(enc({ t: '2026-11-10T00:00:00.000Z' }))).toBeNull();
    expect(decodeCursor(enc({ t: '2026-11-10T00:00:00.000Z', id: '' }))).toBeNull();
  });

  it('returns null for an invalid date', () => {
    expect(decodeCursor(enc({ t: 'yesterday', id: 'x' }))).toBeNull();
  });
});
