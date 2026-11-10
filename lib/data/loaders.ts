import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

// Rules are data (principle 4): e-CMR parties, EU members and the route-rules metadata live in
// data/*.json with `checkedOn` dates and sources. These loaders validate them with zod and cache
// the result per process. Files are read relative to process.cwd() (Render runs `next start`
// from the repo root; output: 'standalone' is not used).

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const iso2 = z.string().regex(/^[A-Z]{2}$/);
const source = z.object({ title: z.string().min(1), url: z.string().url() }).passthrough();

export const ecmrPartiesSchema = z.object({
  meta: z.object({
    description: z.string(),
    checkedOn: dateOnly,
    sources: z.array(source).min(1),
    notes: z.array(z.string()).default([]),
  }),
  signedNotRatified: z.array(z.object({ iso2, name: z.string(), signatureDate: dateOnly })),
  parties: z
    .array(z.object({ iso2, name: z.string(), instrumentDate: dateOnly, inForceDate: dateOnly }))
    .min(1),
});

export const euMembersSchema = z.object({
  meta: z.object({ description: z.string(), checkedOn: dateOnly, sources: z.array(source).min(1) }),
  members: z.array(z.object({ iso2, name: z.string(), since: z.number().int() })).length(27),
});

export const routeRulesMetaSchema = z.object({
  version: z.string(),
  checkedOn: dateOnly,
  staleAfterDays: z.number().int().positive(),
  eftiFrom: dateOnly.default('2027-07-09'),
  sources: z.array(source).min(1),
  notes: z.array(z.string()).default([]),
});

const bordersSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z
    .array(z.object({ properties: z.object({ ISO_A2_EH: z.string() }).passthrough() }).passthrough())
    .min(200),
});

export type EcmrParties = z.infer<typeof ecmrPartiesSchema>;
export type EuMembers = z.infer<typeof euMembersSchema>;
export type RouteRulesMeta = z.infer<typeof routeRulesMetaSchema>;

export const BORDERS_FILE = 'data/borders/ne_50m_admin_0_countries.geojson';

function readJson(rel: string): unknown {
  // Scoped to data/ so the Turbopack tracer does not pull in the whole project.
  return JSON.parse(readFileSync(path.join(process.cwd(), 'data', rel.replace(/^data[\/]/, '')), 'utf8'));
}

function cached<T>(load: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= load());
}

export const loadEcmrParties = cached(() => ecmrPartiesSchema.parse(readJson('data/ecmr-parties.json')));
export const loadEuMembers = cached(() => euMembersSchema.parse(readJson('data/eu-members.json')));
export const loadRouteRulesMeta = cached(() => routeRulesMetaSchema.parse(readJson('data/route-rules-meta.json')));

/**
 * Valid ISO 3166-1 alpha-2 codes from the Natural Earth `ISO_A2_EH` property ("-99" excluded:
 * Somaliland, Northern Cyprus and Siachen have none). FR, NO and XK are only correct in ISO_A2_EH.
 */
export const loadIsoCountries = cached((): Set<string> => {
  const borders = bordersSchema.parse(readJson(BORDERS_FILE));
  const out = new Set<string>();
  for (const f of borders.features) {
    const code = f.properties.ISO_A2_EH;
    if (code !== '-99' && /^[A-Z]{2}$/.test(code)) out.add(code);
  }
  return out;
});
