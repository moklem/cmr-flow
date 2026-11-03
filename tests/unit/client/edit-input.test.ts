import { describe, expect, it } from 'vitest';
import { isSameValue, parseEditInput, parseNumberInput } from '@/lib/client/edit-input';

describe('parseNumberInput', () => {
  it.each([
    ['12', false, 12],
    ['3200', false, 3200],
    ['3.200', false, 3200],
    ['12.500', false, 12500],
    ['3,5', false, 3.5],
    ['3.200,5', false, 3200.5],
    ['3.5', false, 3.5],
    [' 8 ', true, 8],
  ])('%s -> %s', (raw, integer, expected) => {
    expect(parseNumberInput(raw, integer)).toBe(expected);
  });

  it.each([['abc'], ['-3'], ['1,2,3'], ['3.5.5.5x'], ['']])('rejects %j', (raw) => {
    expect(parseNumberInput(raw, false)).toBeUndefined();
  });

  it('rejects a fraction for an integer field', () => {
    expect(parseNumberInput('2,5', true)).toBeUndefined();
  });
});

describe('parseEditInput', () => {
  it('clears a field on an empty entry', () => {
    expect(parseEditInput('string', '  ')).toBeNull();
  });
  it('uppercases and checks a country code', () => {
    expect(parseEditInput('country', 'de')).toBe('DE');
    expect(parseEditInput('country', 'Deu')).toBeUndefined();
  });
  it('accepts only ISO dates for a date field', () => {
    expect(parseEditInput('date', '2026-11-02')).toBe('2026-11-02');
    expect(parseEditInput('date', '02.11.2026')).toBeUndefined();
  });
  it('trims text', () => {
    expect(parseEditInput('string', '  Seehof GmbH ')).toBe('Seehof GmbH');
  });
});

describe('isSameValue (saving the stored value is not an edit)', () => {
  it('matches equal values of the same type', () => {
    expect(isSameValue('DE', 'DE')).toBe(true);
    expect(isSameValue(8, 8)).toBe(true);
    expect(isSameValue(false, false)).toBe(true);
  });
  it('treats nothing and an empty text as the same', () => {
    expect(isSameValue(null, null)).toBe(true);
    expect(isSameValue('', null)).toBe(true);
    expect(isSameValue(null, '')).toBe(true);
  });
  it('detects a real change', () => {
    expect(isSameValue('DE', 'AT')).toBe(false);
    expect(isSameValue(8, 9)).toBe(false);
    expect(isSameValue(false, true)).toBe(false);
    expect(isSameValue(null, 'x')).toBe(false);
    expect(isSameValue('x', null)).toBe(false);
    expect(isSameValue(0, null)).toBe(false);
  });
});
