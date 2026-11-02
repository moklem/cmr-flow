import { describe, expect, it } from 'vitest';
import { resolveDateTokens } from '@/lib/extraction/dates';

const now = new Date('2026-11-02T10:00:00Z');

describe('resolveDateTokens', () => {
  it('resolves relative tokens to ISO dates', () => {
    expect(resolveDateTokens('@today-1d', now)).toBe('2026-11-01');
    expect(resolveDateTokens('@today', now)).toBe('2026-11-02');
    expect(resolveDateTokens('@today+3d', now)).toBe('2026-11-05');
    expect(resolveDateTokens('@today-3d', new Date('2026-03-02T23:59:00Z'))).toBe('2026-02-27');
  });

  it('leaves other strings unchanged', () => {
    expect(resolveDateTokens('Poznań', now)).toBe('Poznań');
    expect(resolveDateTokens('2026-10-01', now)).toBe('2026-10-01');
    expect(resolveDateTokens('@today-1', now)).toBe('@today-1');
  });

  it('works recursively without mutating the input', () => {
    const input = { a: { v: '@today-1d', c: 0.9 }, list: ['@today', 'x'], n: 5, z: null };
    const out = resolveDateTokens(input, now);
    expect(out).toEqual({ a: { v: '2026-11-01', c: 0.9 }, list: ['2026-11-02', 'x'], n: 5, z: null });
    expect(input.a.v).toBe('@today-1d');
  });
});
