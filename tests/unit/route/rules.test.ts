import { describe, expect, it } from 'vitest';
import { reasonMessageEn, flagMessageEn } from '@/lib/route/reason-text';
import { evaluateRoute } from '@/lib/route/rules';
import { buildRulesData, loadRulesData } from '@/lib/route/rules-data';
import { routeCheckResultSchema, routeInputSchema } from '@/lib/route/schema';
import type { RouteInput, RulesData, Verdict } from '@/lib/route/types';

// Hand-built, fixed lists: no network, no files (D-21). BE and HR are deliberately not parties.
const PARTIES = [
  ['DE', '2022-04-05'],
  ['PL', '2019-09-11'],
  ['NL', '2011-06-05'],
  ['FR', '2017-01-03'],
  ['ES', '2011-08-09'],
  ['GB', '2020-03-19'],
  ['CH', '2011-06-05'],
  ['HU', '2024-11-26'],
  ['AT', '2024-11-04'],
  ['SI', '2017-11-13'],
  ['RS', '2026-11-02'],
] as const;

const EU = ['AT', 'BE', 'HR', 'DE', 'FR', 'HU', 'NL', 'PL', 'SI', 'ES'];
const KNOWN = new Set([...PARTIES.map((p) => p[0]), ...EU, 'BA', 'IT', 'XK']);

const SOURCES = [
  { title: 'UN Treaty Collection XI-B-11-b', url: 'https://treaties.un.org/x' },
  { title: 'European Union - EU countries', url: 'https://european-union.europa.eu/x' },
];

function data(over: Partial<RulesData> = {}): RulesData {
  return {
    parties: PARTIES.map(([iso2, inForceDate]) => ({ iso2, inForceDate })),
    euMembers: EU,
    euTransitOk: true,
    checkedOn: { parties: '2026-10-30', euMembers: '2026-11-02', rules: '2026-11-02' },
    rulesVersion: 'test.1',
    staleAfterDays: 90,
    eftiFrom: '2027-07-09',
    today: '2026-11-10',
    evaluatedAt: '2026-11-10T08:00:00.000Z',
    knownCountries: KNOWN,
    sources: SOURCES,
    ...over,
  };
}

function input(over: Partial<RouteInput> & Pick<RouteInput, 'start' | 'end'>): RouteInput {
  return {
    transit: [],
    ferry: false,
    transportDate: '2026-11-16',
    dangerousGoods: false,
    consigneeAcceptsDigital: true,
    route: { distanceKm: null, durationH: null, quality: 'countries_only', overridden: false },
    ...over,
  };
}

const t = (...codes: string[]) => codes.map((iso2) => ({ iso2, km: 10 }));
const ruleIds = (r: ReturnType<typeof evaluateRoute>) => r.reasons.map((x) => x.ruleId);
const flagCodes = (r: ReturnType<typeof evaluateRoute>) => r.flags.map((x) => x.code);

type Row = {
  name: string;
  input: RouteInput;
  verdict: Verdict;
  rules: string[];
  flags: string[];
};

const ROWS: Row[] = [
  {
    name: 'DSV-RD-2026-100001 Antwerp BE to Nuremberg DE: R1 for BE',
    input: input({ start: 'BE', end: 'DE', transit: t('NL') }),
    verdict: 'PRINT_REQUIRED',
    rules: ['R1'],
    flags: [],
  },
  {
    name: 'DSV-RD-2026-100002 Hamburg DE to Poznan PL, no transit',
    input: input({ start: 'DE', end: 'PL' }),
    verdict: 'DIGITAL_OK',
    rules: [],
    flags: [],
  },
  {
    name: 'DSV-RD-2026-100003 Rotterdam NL to Leeds GB via BE and FR, ferry',
    input: input({ start: 'NL', end: 'GB', transit: t('BE', 'FR'), ferry: true }),
    verdict: 'DIGITAL_OK',
    rules: ['R3'],
    flags: ['CUSTOMS_BORDER', 'FERRY'],
  },
  {
    name: 'DSV-RD-2026-100004 Stuttgart DE to Zurich CH',
    input: input({ start: 'DE', end: 'CH' }),
    verdict: 'DIGITAL_OK',
    rules: [],
    flags: ['CUSTOMS_BORDER'],
  },
  {
    name: 'DSV-RD-2026-100005 Lyon FR to Barcelona ES, consignee does not accept digital (R7)',
    input: input({ start: 'FR', end: 'ES', consigneeAcceptsDigital: false }),
    verdict: 'PRINT_RECOMMENDED',
    rules: ['R7'],
    flags: [],
  },
  {
    name: 'DSV-RD-2026-100006 Budapest HU to Belgrade RS on 2026-10-30: R2',
    input: input({ start: 'HU', end: 'RS', transportDate: '2026-10-30' }),
    verdict: 'PRINT_REQUIRED',
    rules: ['R2'],
    flags: ['CUSTOMS_BORDER'],
  },
  {
    name: 'DSV-RD-2026-100007 Budapest HU to Belgrade RS on 2026-11-16',
    input: input({ start: 'HU', end: 'RS', transportDate: '2026-11-16' }),
    verdict: 'DIGITAL_OK',
    rules: [],
    flags: ['CUSTOMS_BORDER'],
  },
  {
    name: 'DSV-RD-2026-100008 Duisburg DE to Lille FR via BE: R3 note',
    input: input({ start: 'DE', end: 'FR', transit: t('NL', 'BE') }),
    verdict: 'DIGITAL_OK',
    rules: ['R3'],
    flags: [],
  },
  {
    name: 'DSV-RD-2026-100009 Linz AT to Ljubljana SI, dangerous goods (R6)',
    input: input({ start: 'AT', end: 'SI', dangerousGoods: true }),
    verdict: 'PRINT_RECOMMENDED',
    rules: ['R6'],
    flags: [],
  },
  {
    name: 'DSV-RD-2026-100010 Cologne DE to Munich DE, domestic (R5)',
    input: input({ start: 'DE', end: 'DE' }),
    verdict: 'PRINT_RECOMMENDED',
    rules: ['R5'],
    flags: [],
  },
  {
    name: 'Zagreb HR to Vienna AT: R1 for HR',
    input: input({ start: 'HR', end: 'AT' }),
    verdict: 'PRINT_REQUIRED',
    rules: ['R1'],
    flags: [],
  },
  {
    name: 'transit through BA (non-EU, non-party): R4',
    input: input({ start: 'HU', end: 'RS', transit: t('BA') }),
    verdict: 'PRINT_REQUIRED',
    rules: ['R4'],
    flags: ['CUSTOMS_BORDER'],
  },
  {
    name: 'Serbia 2026-11-01, the day before entry into force: R2',
    input: input({ start: 'HU', end: 'RS', transportDate: '2026-11-01' }),
    verdict: 'PRINT_REQUIRED',
    rules: ['R2'],
    flags: ['CUSTOMS_BORDER'],
  },
  {
    name: 'Serbia 2026-11-02, the boundary day (party test is <=): no R1, no R2',
    input: input({ start: 'HU', end: 'RS', transportDate: '2026-11-02' }),
    verdict: 'DIGITAL_OK',
    rules: [],
    flags: ['CUSTOMS_BORDER'],
  },
];

describe('evaluateRoute: SPEC 19 verdicts with fixed country lists', () => {
  it.each(ROWS)('$name', (row) => {
    const r = evaluateRoute(row.input, data());
    expect(r.verdict).toBe(row.verdict);
    expect(ruleIds(r)).toEqual(row.rules);
    expect(flagCodes(r)).toEqual(row.flags);
    // The result must satisfy the shared schema (OpenAPI reuses it).
    expect(routeCheckResultSchema.safeParse(r).success).toBe(true);
  });

  it('R2 carries the in-force date; R1 carries the transport date', () => {
    const r2 = evaluateRoute(input({ start: 'HU', end: 'RS', transportDate: '2026-11-01' }), data());
    expect(r2.reasons[0]!.params).toEqual({ country: 'RS', inForceDate: '2026-11-02' });
    const r1 = evaluateRoute(input({ start: 'BE', end: 'DE' }), data());
    expect(r1.reasons[0]!.params).toEqual({ country: 'BE', date: '2026-11-16' });
  });

  it('reasons carry ruleId, outcome, params, basis, sourceUrl and no free text', () => {
    const r = evaluateRoute(input({ start: 'BE', end: 'DE', transit: t('NL', 'HR') }), data());
    for (const reason of r.reasons) {
      expect(Object.keys(reason).sort()).toEqual(['basis', 'outcome', 'params', 'ruleId', 'sourceUrl']);
    }
    const r1 = r.reasons.find((x) => x.ruleId === 'R1')!;
    expect(r1.sourceUrl).toBe('https://treaties.un.org/x');
    expect(r.reasons.find((x) => x.ruleId === 'R3')!.sourceUrl).toBe('https://european-union.europa.eu/x');
  });

  it('euTransitOk false turns R3 into PRINT_RECOMMENDED', () => {
    const r = evaluateRoute(input({ start: 'DE', end: 'FR', transit: t('BE') }), data({ euTransitOk: false }));
    expect(r.verdict).toBe('PRINT_RECOMMENDED');
    expect(r.reasons[0]).toMatchObject({ ruleId: 'R3', outcome: 'PRINT_RECOMMENDED' });
  });

  it('verdict is the maximum over all rules', () => {
    const r = evaluateRoute(
      input({ start: 'BE', end: 'DE', dangerousGoods: true, consigneeAcceptsDigital: false }),
      data(),
    );
    expect(r.verdict).toBe('PRINT_REQUIRED');
    expect(ruleIds(r)).toEqual(['R1', 'R6', 'R7']);
  });

  it('passes route.overridden and the transit list through unchanged', () => {
    const route = { distanceKm: 100, durationH: 2, quality: 'routed' as const, overridden: true, provider: 'ors' as const };
    const r = evaluateRoute(input({ start: 'DE', end: 'PL', transit: t('NL'), route }), data());
    expect(r.route).toEqual(route);
    expect(r.countries.transit).toEqual(t('NL'));
    expect(r.evaluatedAt).toBe('2026-11-10T08:00:00.000Z');
  });

  it('a transit entry equal to start or end is ignored and duplicates count once', () => {
    const r = evaluateRoute(input({ start: 'DE', end: 'FR', transit: t('DE', 'BE', 'BE', 'FR') }), data());
    expect(ruleIds(r)).toEqual(['R3']);
  });
});

describe('evaluateRoute: fail closed (D-09, T-02-04)', () => {
  it('an unknown endpoint code is R1', () => {
    const r = evaluateRoute(input({ start: 'DE', end: 'ZZ' }), data());
    expect(r.verdict).toBe('PRINT_REQUIRED');
    expect(r.reasons).toHaveLength(1);
    expect(r.reasons[0]).toMatchObject({ ruleId: 'R1', params: { country: 'ZZ' } });
  });

  it('an unknown transit code is R4', () => {
    const r = evaluateRoute(input({ start: 'DE', end: 'PL', transit: t('ZZ') }), data());
    expect(r.verdict).toBe('PRINT_REQUIRED');
    expect(ruleIds(r)).toEqual(['R4']);
  });

  it('a code that is in the party list but not in knownCountries is still not trusted', () => {
    const r = evaluateRoute(input({ start: 'DE', end: 'PL' }), data({ knownCountries: new Set(['DE']) }));
    expect(ruleIds(r)).toEqual(['R1']);
  });
});

describe('evaluateRoute: flags', () => {
  it('F3 RULES_STALE when the oldest checkedOn is older than staleAfterDays', () => {
    const fresh = evaluateRoute(input({ start: 'DE', end: 'PL' }), data({ today: '2027-01-27' }));
    // 2026-10-30 + 90 days = 2027-01-28, so 89 days is still fresh.
    expect(flagCodes(fresh)).not.toContain('RULES_STALE');
    const edge = evaluateRoute(input({ start: 'DE', end: 'PL' }), data({ today: '2027-01-28' }));
    expect(flagCodes(edge)).not.toContain('RULES_STALE'); // exactly 90 days, not more
    const stale = evaluateRoute(input({ start: 'DE', end: 'PL' }), data({ today: '2027-01-29' }));
    const f3 = stale.flags.find((f) => f.id === 'F3')!;
    expect(f3).toMatchObject({ code: 'RULES_STALE', level: 'warn', params: { date: '2026-10-30', days: 91 } });
    expect(stale.dataVersion.oldestCheckedOn).toBe('2026-10-30');
  });

  it('F4 EFTI_INFO only on or after eftiFrom and when every country is in the EU', () => {
    const before = evaluateRoute(input({ start: 'DE', end: 'PL', transportDate: '2027-07-08' }), data());
    expect(flagCodes(before)).not.toContain('EFTI_INFO');
    const on = evaluateRoute(input({ start: 'DE', end: 'PL', transportDate: '2027-07-09' }), data());
    expect(flagCodes(on)).toContain('EFTI_INFO');
    const nonEu = evaluateRoute(input({ start: 'DE', end: 'CH', transportDate: '2027-07-09' }), data());
    expect(flagCodes(nonEu)).not.toContain('EFTI_INFO');
    const transitNonEu = evaluateRoute(
      input({ start: 'DE', end: 'PL', transit: t('BA'), transportDate: '2027-07-09' }),
      data(),
    );
    expect(flagCodes(transitNonEu)).not.toContain('EFTI_INFO');
  });

  it('F1 detects an EU to non-EU transition in the middle of the sequence', () => {
    const r = evaluateRoute(input({ start: 'DE', end: 'PL', transit: t('BA') }), data());
    expect(flagCodes(r)).toContain('CUSTOMS_BORDER');
  });
});

describe('evaluateRoute with the real data files (pinned today)', () => {
  const real = loadRulesData({
    today: '2026-11-10',
    euTransitOk: true,
    staleAfterDays: 90,
    now: new Date('2026-11-10T08:00:00.000Z'),
  });

  it('exposes the real Serbia in-force date and the eftiFrom rule data', () => {
    expect(real.parties.find((p) => p.iso2 === 'RS')!.inForceDate).toBe('2026-11-02');
    expect(real.eftiFrom).toBe('2027-07-09');
    expect(real.parties).toHaveLength(42);
    expect(real.parties.some((p) => p.iso2 === 'BE')).toBe(false);
  });

  it.each([
    ['2026-10-30', 'PRINT_REQUIRED', ['R2']],
    ['2026-11-01', 'PRINT_REQUIRED', ['R2']],
    ['2026-11-02', 'DIGITAL_OK', []],
    ['2026-11-16', 'DIGITAL_OK', []],
  ] as const)('Budapest HU to Belgrade RS on %s', (date, verdict, rules) => {
    const r = evaluateRoute(input({ start: 'HU', end: 'RS', transportDate: date }), real);
    expect(r.verdict).toBe(verdict);
    expect(ruleIds(r)).toEqual([...rules]);
    expect(flagCodes(r)).toContain('CUSTOMS_BORDER');
    if (rules.length) expect(r.reasons[0]!.params).toMatchObject({ inForceDate: '2026-11-02' });
  });

  it('the SPEC 19 rows hold against the real party and EU lists', () => {
    const v = (i: RouteInput) => evaluateRoute(i, real);
    expect(v(input({ start: 'BE', end: 'DE' })).verdict).toBe('PRINT_REQUIRED');
    expect(v(input({ start: 'DE', end: 'PL' })).verdict).toBe('DIGITAL_OK');
    const nlGb = v(input({ start: 'NL', end: 'GB', transit: t('BE', 'FR'), ferry: true }));
    expect(nlGb.verdict).toBe('DIGITAL_OK');
    expect(ruleIds(nlGb)).toEqual(['R3']);
    expect(flagCodes(nlGb)).toEqual(['CUSTOMS_BORDER', 'FERRY']);
    expect(flagCodes(v(input({ start: 'DE', end: 'CH' })))).toEqual(['CUSTOMS_BORDER']);
    expect(v(input({ start: 'DE', end: 'CH' })).verdict).toBe('DIGITAL_OK');
    expect(v(input({ start: 'FR', end: 'ES', consigneeAcceptsDigital: false })).verdict).toBe('PRINT_RECOMMENDED');
    expect(v(input({ start: 'DE', end: 'FR', transit: t('BE') })).verdict).toBe('DIGITAL_OK');
    expect(v(input({ start: 'AT', end: 'SI', dangerousGoods: true })).verdict).toBe('PRINT_RECOMMENDED');
    expect(v(input({ start: 'DE', end: 'DE' })).verdict).toBe('PRINT_RECOMMENDED');
    expect(v(input({ start: 'HR', end: 'AT' })).verdict).toBe('PRINT_REQUIRED');
    expect(v(input({ start: 'HU', end: 'RS', transit: t('BA') })).verdict).toBe('PRINT_REQUIRED');
  });

  it('buildRulesData applies the staleAfterDays override and injected clock', () => {
    const d = buildRulesData(
      {
        parties: [],
        euMembers: [],
        knownCountries: new Set(),
        checkedOn: { parties: 'a', euMembers: 'b', rules: 'c' },
        meta: { version: 'v', staleAfterDays: 90, eftiFrom: '2027-07-09', sources: [] },
      },
      { today: '2026-11-10', euTransitOk: false, staleAfterDays: 30, now: new Date('2026-01-01T00:00:00Z') },
    );
    expect(d.staleAfterDays).toBe(30);
    expect(d.euTransitOk).toBe(false);
    expect(d.evaluatedAt).toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('schema and message text', () => {
  it('routeInputSchema rejects a malformed transport date and country code', () => {
    const base = input({ start: 'DE', end: 'PL' });
    expect(routeInputSchema.safeParse(base).success).toBe(true);
    expect(routeInputSchema.safeParse({ ...base, transportDate: '2026-1-5' }).success).toBe(false);
    expect(routeInputSchema.safeParse({ ...base, start: 'de' }).success).toBe(false);
  });

  it('English messages fill the params and use no forbidden claim', () => {
    const r = evaluateRoute(
      input({ start: 'HU', end: 'RS', transit: t('BA'), transportDate: '2026-11-01', ferry: true }),
      data(),
    );
    const texts = [...r.reasons.map(reasonMessageEn), ...r.flags.map(flagMessageEn)];
    expect(texts.join('\n')).toContain('Serbia joins the e-CMR Protocol on 2026-11-02.');
    expect(texts.join('\n')).toContain('Transit through Bosnia');
    expect(texts.join('\n')).toContain('Route includes a ferry crossing.');
    expect(texts.join('\n')).not.toMatch(/\{|undefined/);
  });
});
