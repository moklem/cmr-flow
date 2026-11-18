import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LEDGER_FILE, canStartRun, pingAllowed, readLedger, recordCall, remainingToday } from '@/lib/eval/ledger';

let dir: string;
const day1 = new Date('2026-11-18T23:59:00Z');
const day2 = new Date('2026-11-19T00:00:30Z');
const quiet = () => undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'eval-ledger-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function fill(n: number, now: Date) {
  for (let i = 0; i < n; i++) recordCall(dir, now, quiet);
}

describe('ledger', () => {
  it('starts at 0 and counts every call', () => {
    expect(readLedger({ dir, now: day1 }).count).toBe(0);
    expect(recordCall(dir, day1, quiet)).toBe(1);
    expect(recordCall(dir, day1, quiet)).toBe(2);
    expect(readLedger({ dir, now: day1 })).toEqual({ date: '2026-11-18', count: 2 });
    expect(remainingToday({ dir, now: day1 })).toBe(48);
  });

  it('resets on a new UTC day', () => {
    fill(30, day1);
    expect(readLedger({ dir, now: day2 })).toEqual({ date: '2026-11-19', count: 0 });
    expect(remainingToday({ dir, now: day2 })).toBe(50);
    expect(recordCall(dir, day2, quiet)).toBe(1);
    expect(readLedger({ dir, now: day1 }).count).toBe(30);
  });

  it('treats a corrupt file as empty with a warning', async () => {
    await writeFile(path.join(dir, LEDGER_FILE), '{not json');
    const warnings: string[] = [];
    expect(readLedger({ dir, now: day1, warn: (m) => warnings.push(m) }).count).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(recordCall(dir, day1, quiet)).toBe(1);
  });

  it('canStartRun keeps a margin of 2 under the 50 per day cap', () => {
    fill(34, day1);
    expect(canStartRun(15, { dir, now: day1 })).toBe(false); // 49 > 48
    expect(canStartRun(14, { dir, now: day1 })).toBe(true); // 48 <= 48
    expect(canStartRun(15, { dir, now: day2 })).toBe(true); // new day
  });

  it('refuses a ping at count 49, allows it at 47, and --force overrides', () => {
    fill(47, day1);
    expect(pingAllowed(dir, day1, false)).toBe(true);
    fill(2, day1);
    expect(pingAllowed(dir, day1, false)).toBe(false);
    expect(pingAllowed(dir, day1, true)).toBe(true);
  });
});
