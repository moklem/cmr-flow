import { describe, expect, it } from 'vitest';
import { flagParams, reasonParams, type ParamFormatters } from '@/lib/route/format';

const fake: ParamFormatters = {
  country: (c) => `country:${c}`,
  date: (d) => `date:${d}`,
};

describe('reasonParams', () => {
  it('maps country and date params through the injected formatters', () => {
    expect(reasonParams({ params: { country: 'RS', date: '2026-11-10' } }, fake)).toEqual({
      country: 'country:RS',
      date: 'date:2026-11-10',
    });
  });

  it('maps inForceDate and any *Country param, leaves other params untouched', () => {
    expect(
      reasonParams({ params: { country: 'BE', inForceDate: '2027-01-01', viaCountry: 'NL', km: 12, note: 'x' } }, fake),
    ).toEqual({
      country: 'country:BE',
      inForceDate: 'date:2027-01-01',
      viaCountry: 'country:NL',
      km: 12,
      note: 'x',
    });
  });

  it('returns an empty object for rules without params', () => {
    expect(reasonParams({ params: {} }, fake)).toEqual({});
  });

  it('does not mutate its input', () => {
    const params = { country: 'DE' };
    reasonParams({ params }, fake);
    expect(params).toEqual({ country: 'DE' });
  });
});

describe('flagParams', () => {
  it('maps checkedOn and date through the date formatter and keeps numbers', () => {
    expect(flagParams({ params: { checkedOn: '2026-05-01', days: 193 } }, fake)).toEqual({
      checkedOn: 'date:2026-05-01',
      days: 193,
    });
    expect(flagParams({ params: { date: '2026-05-01', days: 193 } }, fake)).toEqual({
      date: 'date:2026-05-01',
      days: 193,
    });
  });

  it('handles flags without params', () => {
    expect(flagParams({ params: {} }, fake)).toEqual({});
  });
});
