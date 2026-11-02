// Fixture dates are relative so FR-B-13 plausibility (-120..+7 days) keeps passing as time moves
// on. Tokens: @today, @today-3d, @today+2d. Pure; `now` is injected.

const TOKEN = /^@today(?:([+-])(\d{1,4})d)?$/;

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function resolveDateToken(value: string, now: Date): string {
  const m = TOKEN.exec(value);
  if (!m) return value;
  const days = m[2] ? Number(m[2]) * (m[1] === '-' ? -1 : 1) : 0;
  const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return isoDate(new Date(base + days * 86_400_000));
}

/** Replace date tokens in strings, recursively through arrays and objects. Input is not mutated. */
export function resolveDateTokens<T>(value: T, now: Date): T {
  if (typeof value === 'string') return resolveDateToken(value, now) as T;
  if (Array.isArray(value)) return value.map((v) => resolveDateTokens(v, now)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, resolveDateTokens(v, now)]),
    ) as T;
  }
  return value;
}
