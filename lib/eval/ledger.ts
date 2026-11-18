import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Local per-UTC-day call counter (D-03). The free OpenRouter tier allows about 50 requests per day for the
// whole account, so every attempt of the eval script and of `check:model --ping` is counted BEFORE it is
// sent (failures and retries count too, assumption A3). Calls made by the hosted instance are not here.
// Pure file logic with an injectable directory and clock; no env import.

export const LEDGER_FILE = '.eval-ledger.json';
export const DAILY_LIMIT = 50;
export const SAFETY_MARGIN = 2;

export type LedgerOptions = {
  /** Directory that holds .eval-ledger.json. Default: the working directory (repo root). */
  dir?: string;
  now?: Date;
  limit?: number;
  warn?: (message: string) => void;
};

const utcDate = (now: Date): string => now.toISOString().slice(0, 10);
const filePath = (dir: string): string => path.join(dir, LEDGER_FILE);

function readAll(dir: string, warn: (m: string) => void): Record<string, number> {
  const file = filePath(dir);
  if (!existsSync(file)) return {};
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Error('not an object');
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(data)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && typeof v === 'number' && Number.isInteger(v) && v >= 0) out[k] = v;
    }
    return out;
  } catch {
    warn(`${LEDGER_FILE} is unreadable, treating today's count as 0`);
    return {};
  }
}

/** Number of calls counted for the UTC day of `now`. A new UTC day starts at 0. */
export function readLedger(opts: LedgerOptions = {}): { date: string; count: number } {
  const now = opts.now ?? new Date();
  const all = readAll(opts.dir ?? process.cwd(), opts.warn ?? ((m) => console.warn(`WARNING: ${m}`)));
  const date = utcDate(now);
  return { date, count: all[date] ?? 0 };
}

/** Counts one call for today (call this immediately before the request). Returns the new count. */
export function recordCall(dir: string = process.cwd(), now: Date = new Date(), warn?: (m: string) => void): number {
  const all = readAll(dir, warn ?? ((m) => console.warn(`WARNING: ${m}`)));
  const date = utcDate(now);
  all[date] = (all[date] ?? 0) + 1;
  // Keep the last 14 days only.
  const keep = Object.fromEntries(Object.entries(all).sort(([a], [b]) => a.localeCompare(b)).slice(-14));
  writeFileSync(filePath(dir), `${JSON.stringify(keep, null, 2)}\n`);
  return all[date];
}

export function remainingToday(opts: LedgerOptions = {}): number {
  return Math.max(0, (opts.limit ?? DAILY_LIMIT) - readLedger(opts).count);
}

/** False when count + planned would pass limit minus the safety margin. */
export function canStartRun(planned: number, opts: LedgerOptions & { margin?: number } = {}): boolean {
  const limit = opts.limit ?? DAILY_LIMIT;
  const margin = opts.margin ?? SAFETY_MARGIN;
  return readLedger(opts).count + planned <= limit - margin;
}

/** The refusal rule of `check:model --ping`: one request must fit under the margin unless forced. */
export function pingAllowed(dir: string, now: Date, force: boolean): boolean {
  return force || canStartRun(1, { dir, now });
}
