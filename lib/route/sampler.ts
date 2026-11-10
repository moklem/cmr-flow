// Pure single-pass route sampler (D-02). Turf's along helper restarts at the line start on every call
// (11 s measured for a dense 1,460 km route); this walks the coordinates once, O(n).

const EARTH_RADIUS_KM = 6371.0088;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in km between two [lon, lat] points. */
export function haversineKm(a: [number, number], b: [number, number]): number {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type RouteSample = { km: number; p: [number, number] };

/**
 * Points every `stepKm` along the polyline, starting at km 0. The last coordinate is always
 * appended when its distance is greater than the last emitted sample. Zero-length segments are skipped.
 */
export function sampleRoute(coords: [number, number][], stepKm = 1): RouteSample[] {
  if (coords.length === 0) return [];
  const out: RouteSample[] = [{ km: 0, p: coords[0]! }];
  let cum = 0;
  let next = stepKm;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!;
    const b = coords[i]!;
    const len = haversineKm(a, b);
    if (len === 0) continue;
    while (next <= cum + len) {
      const t = (next - cum) / len;
      out.push({ km: next, p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] });
      next += stepKm;
    }
    cum += len;
  }
  const last = out[out.length - 1]!;
  if (last.km < cum) {
    const end: RouteSample = { km: cum, p: coords[coords.length - 1]! };
    // Floating point noise: a final coordinate within a millimetre of the last sample replaces it.
    if (cum - last.km < 1e-6) out[out.length - 1] = end;
    else out.push(end);
  }
  return out;
}
