import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { seedOrders, type SeedParty } from '@/prisma/seed-data/orders';
import { acceptGeocode } from '@/lib/route/geocode';
import { countryAt, loadBorderIndex, segmentRoute } from '@/lib/route/borders';
import { fixtureKey, routeFixtureSchema, type RouteFixture } from '@/lib/route/fixtures';
import { NoRoute, orsDirections, orsGeocode, ProviderUnavailable, type OrsDeps } from '@/lib/route/ors';
import type { PlaceRef, ProviderRoute } from '@/lib/route/provider-types';
import { simplifyGeometry } from '@/lib/route/simplify';
import { createRateLimiter } from '@/lib/api/rate-limit';

// One-off recorder for the route fixtures (D-03, D-21). It calls OpenRouteService once per distinct
// place pair of the ten seeded orders and commits simplified driving-hgv routes under
// fixtures/routes/. Without a key nothing is written (D-21).
// T-02-47: the key is read from the environment and never printed or written anywhere.

export const FIXTURE_TOLERANCE = 0.0003;
/** Stored vertices per route. About 20 bytes each, so well under the 150 KB per file budget. */
export const FIXTURE_MAX_POINTS = 2500;
export const MAX_FILE_BYTES = 150 * 1024;
export const MAX_TOTAL_BYTES = 1.5 * 1024 * 1024;
export const MIN_PLAUSIBLE_KM = 20;

export type Expectation = {
  start: string;
  end: string;
  /** Countries that must appear as transit (computed from the FULL geometry). */
  transitIncludes?: string[];
  /** Route must carry the ferry flag (waycategory bit 8 also marks the Eurotunnel shuttle). */
  ferry?: boolean;
};

/** Per order: declared countries; the two route-specific assertions of SPEC 19 sit on 100008 and 100003. */
export const EXPECTATIONS: Record<string, Expectation> = {
  'DSV-RD-2026-100001': { start: 'BE', end: 'DE' },
  'DSV-RD-2026-100002': { start: 'DE', end: 'PL' },
  'DSV-RD-2026-100003': { start: 'NL', end: 'GB', ferry: true },
  'DSV-RD-2026-100004': { start: 'DE', end: 'CH' },
  'DSV-RD-2026-100005': { start: 'FR', end: 'ES' },
  'DSV-RD-2026-100006': { start: 'HU', end: 'RS' },
  'DSV-RD-2026-100007': { start: 'HU', end: 'RS' },
  'DSV-RD-2026-100008': { start: 'DE', end: 'FR', transitIncludes: ['BE'] },
  'DSV-RD-2026-100009': { start: 'AT', end: 'SI' },
  'DSV-RD-2026-100010': { start: 'DE', end: 'DE' },
};

export type Actual = {
  distanceKm: number;
  ferry: boolean;
  transit: string[];
  /** Country of the first and last route vertex (null at sea or on a coastal sliver). */
  startCountry: string | null;
  endCountry: string | null;
};

/** Returns a list of failure messages, empty when every expectation of every listed order holds. */
export function assertExpectations(orderIds: string[], actual: Actual): string[] {
  const failures: string[] = [];
  for (const id of orderIds) {
    const exp = EXPECTATIONS[id];
    if (!exp) {
      failures.push(`${id}: no expectation defined`);
      continue;
    }
    if (!(actual.distanceKm > MIN_PLAUSIBLE_KM)) {
      failures.push(`${id}: distance ${actual.distanceKm} km is not plausible (> ${MIN_PLAUSIBLE_KM} km expected)`);
    }
    if (actual.startCountry !== null && actual.startCountry !== exp.start) {
      failures.push(`${id}: route starts in ${actual.startCountry}, expected ${exp.start}`);
    }
    if (actual.endCountry !== null && actual.endCountry !== exp.end) {
      failures.push(`${id}: route ends in ${actual.endCountry}, expected ${exp.end}`);
    }
    for (const code of exp.transitIncludes ?? []) {
      if (!actual.transit.includes(code)) {
        failures.push(`${id}: expected ${code} as transit country, got [${actual.transit.join(', ')}]`);
      }
    }
    if (exp.ferry && !actual.ferry) {
      failures.push(`${id}: expected the ferry flag (bit 8 also covers the Eurotunnel shuttle), got false`);
    }
  }
  return failures;
}

export type FixtureMeta = {
  key: string;
  orderIds: string[];
  recordedAt: string;
  fromLabel: string;
  toLabel: string;
};

/**
 * Build the committed fixture. Coordinates are rounded and simplified; `ferry` and `ferryKm` are
 * taken exactly as the provider computed them from the FULL response (Pitfall 10).
 */
export function buildFixture(route: ProviderRoute, meta: FixtureMeta): RouteFixture {
  const coordinates = simplifyGeometry(route.geometry, {
    tolerance: FIXTURE_TOLERANCE,
    maxPoints: FIXTURE_MAX_POINTS,
  });
  return routeFixtureSchema.parse({
    schema: 1,
    key: meta.key,
    orderIds: meta.orderIds,
    provider: 'ors',
    profile: 'driving-hgv',
    recordedAt: meta.recordedAt,
    from: { lat: route.from.lat, lon: route.from.lon, label: meta.fromLabel },
    to: { lat: route.to.lat, lon: route.to.lon, label: meta.toLabel },
    distanceKm: route.distanceKm,
    durationH: route.durationH,
    ferry: route.ferry === true,
    ferryKm: route.ferryKm,
    geometry: { type: 'LineString', coordinates },
  });
}

/** JSON with 2-space indent, one coordinate pair per line, trailing LF. */
export function formatFixture(fx: RouteFixture): string {
  const pretty = JSON.stringify(fx, null, 2);
  return `${pretty.replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)\s+\]/g, '[$1, $2]')}\n`;
}

export function fixtureFileName(key: string): string {
  return `${key.replace(/>/g, '__').replace(/\|/g, '_').replace(/[^a-z0-9_-]/g, '-')}.json`;
}

/** Budget violations: 150 KB per file and 1.5 MB in total (empty list when fine). */
export function checkBudget(files: { name: string; bytes: number }[]): string[] {
  const out: string[] = [];
  let total = 0;
  for (const f of files) {
    total += f.bytes;
    if (f.bytes > MAX_FILE_BYTES) out.push(`${f.name} is ${f.bytes} bytes (limit ${MAX_FILE_BYTES})`);
  }
  if (total > MAX_TOTAL_BYTES) out.push(`fixtures total ${total} bytes (limit ${MAX_TOTAL_BYTES})`);
  return out;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type Flags = { only: string | null; dryRun: boolean; force: boolean; saveSamples: boolean };

function parseFlags(argv: string[]): Flags {
  const flags: Flags = { only: null, dryRun: false, force: false, saveSamples: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--force') flags.force = true;
    else if (a === '--save-samples') flags.saveSamples = true;
    else if (a === '--only') flags.only = argv[++i] ?? null;
  }
  return flags;
}

const toPlace = (p: SeedParty): PlaceRef => ({
  address: p.address,
  postcode: p.postcode,
  city: p.city,
  countryIso2: p.countryIso2,
});

const SAMPLE_FILES: Record<string, string> = {
  Antwerp: 'live-geocode-antwerp.json',
  'Poznań': 'live-geocode-poznan.json',
};

async function main(): Promise<void> {
  loadDotenv({ quiet: true });
  const flags = parseFlags(process.argv.slice(2));
  const apiKey = process.env.ORS_API_KEY?.trim();
  if (!apiKey) {
    console.error(
      'ORS_API_KEY is not set. Sign up at https://openrouteservice.org/dev/#/signup, create a token and put it in .env.\n' +
        'Fixtures are only ever recorded from the real service (D-21): without a key nothing is written.',
    );
    process.exit(1);
  }

  // Capture raw geocode bodies for the live samples (assumption A1). Only response bodies are kept.
  const rawBodies = new Map<string, string>();
  const capturingFetch: typeof fetch = async (input, init) => {
    const res = await fetch(input, init);
    if (flags.saveSamples && String(input instanceof URL ? input.pathname : input).includes('/geocode/')) {
      const url = input instanceof URL ? input : new URL(String(input));
      const locality = url.searchParams.get('locality') ?? '';
      if (res.ok && SAMPLE_FILES[locality] && !rawBodies.has(locality)) {
        rawBodies.set(locality, await res.clone().text());
      }
    }
    return res;
  };
  const deps: OrsDeps = {
    apiKey,
    fetch: capturingFetch,
    limiter: createRateLimiter({ limit: 1000, windowMs: 60_000 }),
  };

  const index = loadBorderIndex();
  const orders = seedOrders(new Date()).filter((o) => !flags.only || o.dsvOrderId === flags.only);
  if (orders.length === 0) {
    console.error(`No seeded order matches --only ${flags.only}`);
    process.exit(1);
  }

  // De-duplicate by place pair (orders 100006 and 100007 share one fixture).
  const pairs = new Map<string, { from: SeedParty; to: SeedParty; orderIds: string[] }>();
  for (const o of orders) {
    const key = fixtureKey(toPlace(o.takingOverPlace), toPlace(o.deliveryPlace));
    const hit = pairs.get(key);
    if (hit) hit.orderIds.push(o.dsvOrderId);
    else pairs.set(key, { from: o.takingOverPlace, to: o.deliveryPlace, orderIds: [o.dsvOrderId] });
  }

  const geoCache = new Map<string, { lat: number; lon: number; label: string }>();
  const dir = path.join(process.cwd(), 'fixtures', 'routes');
  const recordedAt = new Date().toISOString().slice(0, 10);
  let failed = 0;
  let written = 0;
  let calls = 0;
  const paced = async () => {
    if (calls++ > 0) await sleep(2100);
  };

  const geocode = async (p: SeedParty): Promise<{ lat: number; lon: number; label: string } | string> => {
    const place = toPlace(p);
    const k = `${p.address}|${p.postcode}|${p.city}|${p.countryIso2}`;
    const cached = geoCache.get(k);
    if (cached) return cached;
    await paced();
    const hit = await orsGeocode(place, deps);
    if (!hit) return `geocode of ${p.city} returned nothing`;
    const verdict = acceptGeocode(hit, p.countryIso2, index);
    if (!verdict.accepted) {
      return `geocode of ${p.city} rejected (${verdict.reason}, layer ${hit.layer}, confidence ${hit.confidence})`;
    }
    const out = { lat: hit.lat, lon: hit.lon, label: hit.label ?? `${p.city}, ${p.countryIso2}` };
    geoCache.set(k, out);
    return out;
  };

  for (const [key, pair] of pairs) {
    const tag = pair.orderIds.map((id) => id.slice(-6)).join('+');
    try {
      const from = await geocode(pair.from);
      if (typeof from === 'string') throw new Error(from);
      const to = await geocode(pair.to);
      if (typeof to === 'string') throw new Error(to);
      await paced();
      const route = await orsDirections(from, to, deps);

      const startIso2 = pair.from.countryIso2;
      const endIso2 = pair.to.countryIso2;
      const seg = segmentRoute(route.geometry, index, { startIso2, endIso2 });
      const first = route.geometry[0]!;
      const last = route.geometry[route.geometry.length - 1]!;
      const failures = assertExpectations(pair.orderIds, {
        distanceKm: route.distanceKm,
        ferry: route.ferry === true,
        transit: seg.transit.map((t) => t.iso2),
        startCountry: countryAt(index, first[0], first[1], startIso2),
        endCountry: countryAt(index, last[0], last[1], endIso2),
      });

      const fx = buildFixture(route, {
        key,
        orderIds: pair.orderIds,
        recordedAt,
        fromLabel: from.label,
        toLabel: to.label,
      });
      // The simplified line must tell the same transit story as the full response.
      const segSimple = segmentRoute(fx.geometry.coordinates, index, { startIso2, endIso2 });
      const full = seg.transit.map((t) => t.iso2).join(',');
      const simple = segSimple.transit.map((t) => t.iso2).join(',');
      if (full !== simple) failures.push(`simplified geometry changes transit: full [${full}] vs simplified [${simple}]`);

      console.log(
        `${tag} ${key}: ${route.distanceKm} km, ${route.durationH} h, ferry=${route.ferry === true} (${route.ferryKm} km), ` +
          `transit=[${seg.transit.map((t) => `${t.iso2} ${t.km}`).join(', ')}], points ${route.geometry.length} -> ${fx.geometry.coordinates.length}`,
      );
      if (failures.length > 0 && !flags.force) {
        failed++;
        for (const f of failures) console.error(`  EXPECTATION FAILED: ${f}`);
        console.error('  nothing written for this pair');
        continue;
      }
      for (const f of failures) console.warn(`  forced past: ${f}`);
      if (!flags.dryRun) {
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, fixtureFileName(key)), formatFixture(fx), 'utf8');
        written++;
      }
    } catch (err) {
      failed++;
      const reason =
        err instanceof ProviderUnavailable
          ? `provider unavailable: ${err.reason}`
          : err instanceof NoRoute
            ? 'no route found'
            : err instanceof Error
              ? err.message
              : 'unknown error';
      console.error(`${tag} ${key}: FAILED ${reason}`);
      if (err instanceof ProviderUnavailable && (err.reason === 'rate_limited' || err.reason.startsWith('auth_'))) {
        console.error('Stopping: rate limit or authentication problem, not retrying.');
        break;
      }
    }
  }

  if (flags.saveSamples && !flags.dryRun) {
    const sampleDir = path.join(process.cwd(), 'tests', 'fixtures', 'ors');
    await mkdir(sampleDir, { recursive: true });
    for (const [locality, body] of rawBodies) {
      const pretty = `${JSON.stringify(JSON.parse(body), null, 2)}\n`;
      await writeFile(path.join(sampleDir, SAMPLE_FILES[locality]!), pretty, 'utf8');
      console.log(`wrote sample ${SAMPLE_FILES[locality]}`);
    }
  }

  if (!flags.dryRun) {
    try {
      const names = (await readdir(dir)).filter((f) => f.endsWith('.json'));
      const files = await Promise.all(names.map(async (name) => ({ name, bytes: (await stat(path.join(dir, name))).size })));
      for (const v of checkBudget(files)) {
        failed++;
        console.error(`BUDGET: ${v}`);
      }
    } catch {
      // no fixture directory yet
    }
  }

  console.log(`Summary: ${pairs.size} pairs, ${written} written, ${failed} failed${flags.dryRun ? ' (dry run)' : ''}`);
  if (failed > 0) process.exit(1);
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : 'record-routes failed');
    process.exit(1);
  });
}
