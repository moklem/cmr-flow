import { lineString } from '@turf/helpers';
import { simplify } from '@turf/simplify';

// Douglas-Peucker simplification of route geometry for cache storage (RESEARCH Pattern 1).
// 0.0003 degrees is about 30 m, well below the Natural Earth 50m border error. The ferry flag and
// ferryKm must be computed BEFORE this runs: the waycategory indices do not survive it (Pitfall 10).

export const SIMPLIFY_TOLERANCE = 0.0003;
export const MAX_STORED_POINTS = 400;

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

function dedupe(coords: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const c of coords) {
    const last = out[out.length - 1];
    if (!last || last[0] !== c[0] || last[1] !== c[1]) out.push(c);
  }
  return out;
}

/** Simplify to at most `maxPoints` points, loosening the tolerance step by step. Pure. */
export function simplifyGeometry(
  coords: [number, number][],
  opts: { tolerance?: number; maxPoints?: number } = {},
): [number, number][] {
  const maxPoints = opts.maxPoints ?? MAX_STORED_POINTS;
  let tolerance = opts.tolerance ?? SIMPLIFY_TOLERANCE;
  let current = dedupe(coords.map((c) => [round5(c[0]), round5(c[1])] as [number, number]));
  if (current.length <= 2) return current;
  for (let i = 0; i < 30; i++) {
    const out = simplify(lineString(current), { tolerance, highQuality: true }).geometry.coordinates.map(
      (c) => [round5(c[0]!), round5(c[1]!)] as [number, number],
    );
    current = dedupe(out);
    if (current.length <= maxPoints) return current;
    tolerance *= 1.5;
  }
  return current;
}
