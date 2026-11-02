import { statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BORDERS_FILE,
  loadEcmrParties,
  loadEuMembers,
  loadIsoCountries,
  loadRouteRulesMeta,
} from '@/lib/data/loaders';

describe('rules-as-data files', () => {
  it('every file parses and carries checkedOn and sources', () => {
    const parties = loadEcmrParties();
    const eu = loadEuMembers();
    const meta = loadRouteRulesMeta();
    expect(parties.meta.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(parties.meta.sources.length).toBeGreaterThan(0);
    expect(eu.meta.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(eu.meta.sources.length).toBeGreaterThan(0);
    expect(meta.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(meta.sources.length).toBeGreaterThan(0);
    expect(meta.staleAfterDays).toBeGreaterThan(0);
  });

  it('42 e-CMR parties; Belgium only signed (not a party)', () => {
    const parties = loadEcmrParties();
    expect(parties.parties).toHaveLength(42);
    expect(parties.parties.some((p) => p.iso2 === 'BE')).toBe(false);
    expect(parties.signedNotRatified.some((p) => p.iso2 === 'BE')).toBe(true);
  });

  it('27 EU members; the EU members that are not e-CMR parties are BE, HR, CY, IE, MT (SPEC §11.4)', () => {
    const eu = loadEuMembers().members.map((m) => m.iso2);
    expect(eu).toHaveLength(27);
    const party = new Set(loadEcmrParties().parties.map((p) => p.iso2));
    expect(eu.filter((c) => !party.has(c)).sort()).toEqual(['BE', 'CY', 'HR', 'IE', 'MT']);
  });

  it('every iso2 in the data files is a valid country in the borders file', () => {
    const iso = loadIsoCountries();
    const all = [
      ...loadEcmrParties().parties.map((p) => p.iso2),
      ...loadEcmrParties().signedNotRatified.map((p) => p.iso2),
      ...loadEuMembers().members.map((m) => m.iso2),
    ];
    expect(all.filter((c) => !iso.has(c))).toEqual([]);
  });

  it('the borders file is the 1:50m Natural Earth file and ISO_A2_EH has no -99 for the countries we use', () => {
    expect(statSync(path.join(process.cwd(), BORDERS_FILE)).size).toBeGreaterThan(2_000_000);
    const iso = loadIsoCountries();
    for (const c of ['FR', 'NO', 'XK', 'CH', 'GB', 'RS', 'BE', 'DE', 'PL', 'NL', 'HU']) expect(iso.has(c), c).toBe(true);
    expect(iso.has('-99')).toBe(false);
    expect(iso.has('XX')).toBe(false);
  });

  it('route-rules-meta records where the borders file came from', () => {
    const src = loadRouteRulesMeta().sources.find((s) => s.url.includes('ne_50m_admin_0_countries'));
    expect(src).toBeDefined();
  });
});
