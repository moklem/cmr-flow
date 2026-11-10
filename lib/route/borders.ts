import { readFileSync } from 'node:fs';
import path from 'node:path';
import { point } from '@turf/helpers';
import { booleanPointInPolygon } from '@turf/boolean-point-in-polygon';
import { BORDERS_FILE } from '@/lib/data/loaders';
import { sampleRoute } from './sampler';

// Country lookup from Natural Earth admin-0 polygons (FR-R-03, D-02). The index holds one record
// per polygon PART: France's feature includes overseas territories, so a per-feature bbox spans the
// globe and would defeat the prefilter.

type Ring = number[][];
type BBox = [number, number, number, number]; // minLon, minLat, maxLon, maxLat

export type BorderPart = { iso2: string; bbox: BBox; polygon: Ring[] };
export type BorderIndex = { parts: BorderPart[]; byIso: Map<string, BorderPart[]> };

type BorderFeature = {
  properties?: { ISO_A2_EH?: string } | null;
  geometry?: { type: string; coordinates: unknown } | null;
};
export type BorderCollection = { type?: string; features: BorderFeature[] };

function bboxOf(polygon: Ring[]): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of polygon[0]!) {
    if (x! < minX) minX = x!;
    if (x! > maxX) maxX = x!;
    if (y! < minY) minY = y!;
    if (y! > maxY) maxY = y!;
  }
  return [minX, minY, maxX, maxY];
}

/** Pure: build the per-part index. Features whose ISO_A2_EH is not a two-letter code (-99) are dropped. */
export function buildBorderIndex(fc: BorderCollection): BorderIndex {
  const parts: BorderPart[] = [];
  const byIso = new Map<string, BorderPart[]>();
  const push = (iso2: string, polygon: Ring[]) => {
    if (polygon.length === 0 || polygon[0]!.length === 0) return;
    const part: BorderPart = { iso2, bbox: bboxOf(polygon), polygon };
    parts.push(part);
    const list = byIso.get(iso2);
    if (list) list.push(part);
    else byIso.set(iso2, [part]);
  };
  for (const f of fc.features) {
    const iso2 = f.properties?.ISO_A2_EH;
    if (!iso2 || !/^[A-Z]{2}$/.test(iso2) || !f.geometry) continue;
    if (f.geometry.type === 'Polygon') push(iso2, f.geometry.coordinates as Ring[]);
    else if (f.geometry.type === 'MultiPolygon') {
      for (const poly of f.geometry.coordinates as Ring[][]) push(iso2, poly);
    }
  }
  return { parts, byIso };
}

let singleton: BorderIndex | undefined;

/** Lazy module singleton: reads the Natural Earth file on first call, never at import. */
export function loadBorderIndex(): BorderIndex {
  singleton ??= buildBorderIndex(
    JSON.parse(readFileSync(path.join(process.cwd(), BORDERS_FILE), 'utf8')) as BorderCollection,
  );
  return singleton;
}

function inPart(part: BorderPart, lon: number, lat: number): boolean {
  const b = part.bbox;
  if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) return false;
  return booleanPointInPolygon(point([lon, lat]), { type: 'Polygon', coordinates: part.polygon });
}

/** Country at a point, or null at sea. Tries the previous country first (routes stay in a country for long runs). */
export function countryAt(index: BorderIndex, lon: number, lat: number, prevIso2?: string | null): string | null {
  if (prevIso2) {
    for (const part of index.byIso.get(prevIso2) ?? []) if (inPart(part, lon, lat)) return prevIso2;
  }
  for (const part of index.parts) {
    if (part.iso2 === prevIso2) continue;
    if (inPart(part, lon, lat)) return part.iso2;
  }
  return null;
}

export type Segment = { iso2: string | null; km: number };

export type SegmentResult = {
  segments: Segment[];
  transit: { iso2: string; km: number }[];
  seaKm: number;
  longestSeaRunKm: number;
  /** Fallback hint only for routes whose provider gave no ferry flag (longest sea run >= 10 km). */
  ferryInferred: boolean;
  totalKm: number;
};

export type SegmentOpts = {
  startIso2: string;
  endIso2: string;
  stepKm?: number;
  minTransitKm?: number;
  absorbBelowKm?: number;
};

/**
 * Turn a route polyline ([lon, lat] pairs) into ordered country segments. Start and end countries
 * are the declared ones, never the first and last sample (coastal centroids can fall outside their
 * polygon at 50m). Transit = other countries with at least `minTransitKm` on the route.
 */
export function segmentRoute(coords: [number, number][], index: BorderIndex, opts: SegmentOpts): SegmentResult {
  const stepKm = opts.stepKm ?? 1;
  const minTransitKm = opts.minTransitKm ?? 2;
  const absorbBelowKm = opts.absorbBelowKm ?? 2;
  const samples = sampleRoute(coords, stepKm);

  // Each sample accounts for the distance to the next one.
  let runs: Segment[] = [];
  let prev: string | null = null;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    const iso2 = countryAt(index, s.p[0], s.p[1], prev);
    prev = iso2;
    const km = i + 1 < samples.length ? samples[i + 1]!.km - s.km : 0;
    const last = runs[runs.length - 1];
    if (last && last.iso2 === iso2) last.km += km;
    else runs.push({ iso2, km });
  }

  // Absorb short null runs into a neighbour (previous run, else next), then merge equal neighbours.
  const absorbed: Segment[] = [];
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i]!;
    if (run.iso2 === null && run.km < absorbBelowKm && runs.length > 1) {
      const target = absorbed.length > 0 ? absorbed[absorbed.length - 1]! : runs[i + 1]!;
      target.km += run.km;
      continue;
    }
    const last = absorbed[absorbed.length - 1];
    if (last && last.iso2 === run.iso2) last.km += run.km;
    else absorbed.push({ ...run });
  }
  runs = absorbed;

  const sums = new Map<string, number>();
  const order: string[] = [];
  let seaKm = 0;
  let longestSeaRunKm = 0;
  for (const r of runs) {
    if (r.iso2 === null) {
      seaKm += r.km;
      if (r.km > longestSeaRunKm) longestSeaRunKm = r.km;
      continue;
    }
    if (!sums.has(r.iso2)) order.push(r.iso2);
    sums.set(r.iso2, (sums.get(r.iso2) ?? 0) + r.km);
  }
  const transit = order
    .filter((c) => c !== opts.startIso2 && c !== opts.endIso2 && sums.get(c)! >= minTransitKm)
    .map((iso2) => ({ iso2, km: Math.round(sums.get(iso2)! * 10) / 10 }));

  return {
    segments: runs,
    transit,
    seaKm,
    longestSeaRunKm,
    ferryInferred: longestSeaRunKm >= 10,
    totalKm: samples.length > 0 ? samples[samples.length - 1]!.km : 0,
  };
}
