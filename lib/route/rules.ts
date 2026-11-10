import type { RouteCheckResult, RouteFlag, RouteInput, RouteReason, RulesData, Verdict } from './types';

// Pure rules engine (SPEC 11.3, FR-R-08). No I/O, no clock, no country literals: every list and
// date comes in through `data`. Dates are YYYY-MM-DD strings compared lexicographically, which
// equals date order and avoids timezone surprises. Unknown country codes fail closed (T-02-04).

const RANK: Record<Verdict, number> = { DIGITAL_OK: 0, PRINT_RECOMMENDED: 1, PRINT_REQUIRED: 2 };

const BASIS = {
  R1: 'e-CMR Protocol; conservative practice',
  R2: 'Protocol Art. 8(2)',
  R3: 'Directive 2020/1057 as read by TransFollow',
  R4: 'conservative',
  R5: 'CMR Art. 1',
  R6: 'ADR (separate regime)',
  R7: 'practice',
} as const;

/** Oldest of the three checkedOn dates (YYYY-MM-DD strings compare like dates). */
export function oldestCheckedOn(c: { parties: string; euMembers: string; rules: string }): string {
  return [c.parties, c.euMembers, c.rules].sort()[0]!;
}

/** Whole days between two YYYY-MM-DD strings (the only date arithmetic in the engine). */
function daysBetween(from: string, to: string): number {
  const ms = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y!, m! - 1, d!);
  };
  return Math.floor((ms(to) - ms(from)) / 86_400_000);
}

export function evaluateRoute(input: RouteInput, data: RulesData): RouteCheckResult {
  const date = input.transportDate;
  const known = (c: string) => data.knownCountries.has(c);
  const isEu = (c: string) => known(c) && data.euMembers.includes(c);
  const inForce = (c: string): string | null => {
    if (!known(c)) return null;
    return data.parties.find((p) => p.iso2 === c)?.inForceDate ?? null;
  };
  const isParty = (c: string) => {
    const d = inForce(c);
    return d !== null && d <= date;
  };

  const urlFor = (needle: string): string | null =>
    data.sources.find((s) => s.title.toLowerCase().includes(needle))?.url ?? null;
  const treatyUrl = urlFor('un treaty collection');
  const euUrl = urlFor('european union');

  const reasons: RouteReason[] = [];
  const add = (r: RouteReason) => reasons.push(r);

  // Endpoints (R1 / R2), once per distinct country.
  const endpoints = input.start === input.end ? [input.start] : [input.start, input.end];
  for (const c of endpoints) {
    if (isParty(c)) continue;
    const future = inForce(c);
    if (future !== null && future > date) {
      add({
        ruleId: 'R2',
        outcome: 'PRINT_REQUIRED',
        params: { country: c, inForceDate: future },
        basis: BASIS.R2,
        sourceUrl: treatyUrl,
      });
    } else {
      add({
        ruleId: 'R1',
        outcome: 'PRINT_REQUIRED',
        params: { country: c, date },
        basis: BASIS.R1,
        sourceUrl: treatyUrl,
      });
    }
  }

  // Transit (R3 / R4): distinct countries that are neither start nor end.
  const transit = input.transit.filter(
    (t, i, all) => t.iso2 !== input.start && t.iso2 !== input.end && all.findIndex((x) => x.iso2 === t.iso2) === i,
  );
  for (const t of transit) {
    if (isParty(t.iso2)) continue;
    if (isEu(t.iso2)) {
      add({
        ruleId: 'R3',
        outcome: data.euTransitOk ? 'DIGITAL_OK' : 'PRINT_RECOMMENDED',
        params: { country: t.iso2 },
        basis: BASIS.R3,
        sourceUrl: euUrl,
      });
    } else {
      add({
        ruleId: 'R4',
        outcome: 'PRINT_REQUIRED',
        params: { country: t.iso2 },
        basis: BASIS.R4,
        sourceUrl: treatyUrl,
      });
    }
  }

  if (input.start === input.end) {
    add({
      ruleId: 'R5',
      outcome: 'PRINT_RECOMMENDED',
      params: { country: input.start },
      basis: BASIS.R5,
      sourceUrl: null,
    });
  }
  if (input.dangerousGoods) {
    add({ ruleId: 'R6', outcome: 'PRINT_RECOMMENDED', params: {}, basis: BASIS.R6, sourceUrl: null });
  }
  if (!input.consigneeAcceptsDigital) {
    add({ ruleId: 'R7', outcome: 'PRINT_RECOMMENDED', params: {}, basis: BASIS.R7, sourceUrl: null });
  }

  let verdict: Verdict = 'DIGITAL_OK';
  for (const r of reasons) if (RANK[r.outcome] > RANK[verdict]) verdict = r.outcome;

  // Flags.
  const sequence = [input.start, ...transit.map((t) => t.iso2), input.end];
  const flags: RouteFlag[] = [];
  let crossesEuBorder = false;
  for (let i = 1; i < sequence.length; i++) {
    if (isEu(sequence[i - 1]!) !== isEu(sequence[i]!)) crossesEuBorder = true;
  }
  if (crossesEuBorder) flags.push({ id: 'F1', code: 'CUSTOMS_BORDER', level: 'info', params: {} });
  if (input.ferry) flags.push({ id: 'F2', code: 'FERRY', level: 'info', params: {} });

  const oldest = oldestCheckedOn(data.checkedOn);
  const age = daysBetween(oldest, data.today);
  if (age > data.staleAfterDays) {
    flags.push({ id: 'F3', code: 'RULES_STALE', level: 'warn', params: { date: oldest, days: age } });
  }
  if (date >= data.eftiFrom && sequence.every(isEu)) {
    flags.push({ id: 'F4', code: 'EFTI_INFO', level: 'info', params: { date: data.eftiFrom } });
  }

  return {
    verdict,
    reasons,
    flags,
    countries: { start: input.start, end: input.end, transit: input.transit, ferry: input.ferry },
    route: input.route,
    dataVersion: {
      ecmrPartiesCheckedOn: data.checkedOn.parties,
      euMembersCheckedOn: data.checkedOn.euMembers,
      rulesCheckedOn: data.checkedOn.rules,
      rulesVersion: data.rulesVersion,
      oldestCheckedOn: oldest,
    },
    evaluatedAt: data.evaluatedAt,
    transportDate: date,
  };
}
