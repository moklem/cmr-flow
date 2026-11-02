import { describe, expect, it } from 'vitest';
import { parseEuropeanNumber } from '@/lib/validation/numbers';

describe('parseEuropeanNumber', () => {
  it.each([
    ['1.250,5', 1250.5],
    ['1 250', 1250],
    ['1 250', 1250],
    ['12,500 kg', 12500],
    ['1,250', 1250],
    ['1.250', 1250],
    ['12.5', 12.5],
    ['12,5', 12.5],
    ['0,85', 0.85],
    ['0,850', 0.85],
    ['1,250,500', 1250500],
    ['1,250.50', 1250.5],
    ['12500', 12500],
    ['1250,5', 1250.5],
    ['8400 kg', 8400],
    ["1'250", 1250],
    ['-3,5', -3.5],
  ])('%s -> %s', (input, expected) => {
    expect(parseEuropeanNumber(input)).toBe(expected);
  });

  it.each([['abc'], [''], [null], [undefined], ['kg']])('%s -> null', (input) => {
    expect(parseEuropeanNumber(input as string | null | undefined)).toBeNull();
  });

  it('takes the first number and ignores trailing words', () => {
    expect(parseEuropeanNumber('24 pallets')).toBe(24);
  });
});
