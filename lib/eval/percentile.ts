// Pure percentile helpers for the eval and latency scripts (NFR-01, D-08). No env, no file access.

/** Nearest-rank percentile (p in 0..100). An empty list gives null. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  if (!(p >= 0 && p <= 100)) throw new Error(`percentile needs 0..100, got ${p}`);
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] ?? null;
}

/** Median; the mean of the two middle values for an even count. An empty list gives null. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid];
  const lo = sorted[mid - 1];
  if (hi === undefined) return null;
  return sorted.length % 2 === 1 || lo === undefined ? hi : (lo + hi) / 2;
}

export type LatencyStats = { n: number; median: number | null; p95: number | null };

export function latencyStats(values: readonly number[]): LatencyStats {
  return { n: values.length, median: median(values), p95: percentile(values, 95) };
}

/** NFR-01: median under 30 s and p95 under 60 s (values in ms). null when there is no data. */
export function nfr01Verdict(stats: LatencyStats, medianLimitMs = 30_000, p95LimitMs = 60_000) {
  if (stats.median === null || stats.p95 === null) return { median: null, p95: null };
  return { median: stats.median < medianLimitMs, p95: stats.p95 < p95LimitMs };
}
