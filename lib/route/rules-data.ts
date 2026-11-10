import { loadEcmrParties, loadEuMembers, loadIsoCountries, loadRouteRulesMeta } from '@/lib/data/loaders';
import { env } from '@/lib/env';
import type { RulesData } from './types';

type RawRules = {
  parties: { iso2: string; inForceDate: string }[];
  euMembers: string[];
  knownCountries: Set<string>;
  checkedOn: { parties: string; euMembers: string; rules: string };
  meta: {
    version: string;
    staleAfterDays: number;
    eftiFrom: string;
    sources: { title: string; url: string }[];
  };
};

type BuildOpts = { today: string; euTransitOk: boolean; staleAfterDays?: number; now?: Date };

/** Pure: assemble RulesData from already loaded data. */
export function buildRulesData(raw: RawRules, opts: BuildOpts): RulesData {
  return {
    parties: raw.parties.map((p) => ({ iso2: p.iso2, inForceDate: p.inForceDate })),
    euMembers: [...raw.euMembers],
    euTransitOk: opts.euTransitOk,
    checkedOn: raw.checkedOn,
    rulesVersion: raw.meta.version,
    staleAfterDays: opts.staleAfterDays ?? raw.meta.staleAfterDays,
    eftiFrom: raw.meta.eftiFrom,
    today: opts.today,
    evaluatedAt: (opts.now ?? new Date()).toISOString(),
    knownCountries: raw.knownCountries,
    sources: raw.meta.sources.map((s) => ({ title: s.title, url: s.url })),
  };
}

/**
 * Load the data files and apply env settings. Env is read only for options the caller omits, so
 * tests can pin everything and never need DATABASE_URL.
 */
export function loadRulesData(opts: Partial<BuildOpts> = {}): RulesData {
  const parties = loadEcmrParties();
  const eu = loadEuMembers();
  const meta = loadRouteRulesMeta();
  const now = opts.now ?? new Date();
  return buildRulesData(
    {
      parties: parties.parties,
      euMembers: eu.members.map((m) => m.iso2),
      knownCountries: loadIsoCountries(),
      checkedOn: { parties: parties.meta.checkedOn, euMembers: eu.meta.checkedOn, rules: meta.checkedOn },
      meta,
    },
    {
      today: opts.today ?? now.toISOString().slice(0, 10),
      euTransitOk: opts.euTransitOk ?? env.EU_TRANSIT_OK,
      staleAfterDays: opts.staleAfterDays ?? env.RULES_STALE_DAYS ?? undefined,
      now,
    },
  );
}
