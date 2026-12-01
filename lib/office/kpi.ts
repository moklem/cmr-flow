import { prisma } from '@/lib/db';
import type { PrismaClient } from '@/generated/prisma/client';

// "Today" is the Europe/Berlin calendar day (D-17), whatever the server or browser timezone is.
const TZ = 'Europe/Berlin';
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const offFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset', hour: '2-digit' });

function offsetMin(d: Date): number {
  const v = offFmt.formatToParts(d).find((x) => x.type === 'timeZoneName')?.value ?? ''; // "GMT+01:00"
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(v);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
}

/** Start (00:00 local) of the Europe/Berlin calendar day that contains `now`, as a UTC instant. */
export function berlinDayStart(now: Date): Date {
  const [y, m, d] = dayFmt.format(now).split('-').map(Number) as [number, number, number];
  const utcMidnight = Date.UTC(y, m - 1, d);
  let guess = utcMidnight - offsetMin(new Date(utcMidnight)) * 60_000;
  // Second pass picks the offset that is valid at local midnight (matters on the two DST days).
  guess = utcMidnight - offsetMin(new Date(guess)) * 60_000;
  return new Date(guess);
}

/** Median of (decidedAt - capturedAt) in minutes; even count averages the middle two; empty gives null. */
export function medianMinutes(rows: { capturedAt: Date; decidedAt: Date }[]): number | null {
  if (rows.length === 0) return null;
  const mins = rows.map((r) => (r.decidedAt.getTime() - r.capturedAt.getTime()) / 60_000).sort((a, b) => a - b);
  const mid = Math.floor(mins.length / 2);
  return mins.length % 2 === 1 ? mins[mid]! : (mins[mid - 1]! + mins[mid]!) / 2;
}

export type Kpis = {
  dayStart: string;
  recordsToday: number;
  medianMinutes: number | null;
  approvedToday: number;
  /** Of those, approved by the system through the automatic rule (SPEC 24.15). */
  autoApprovedToday: number;
  openTotal: number;
  noFlag: number;
  openByFlag: { code: string; count: number }[];
};

export async function loadKpis(db: PrismaClient = prisma, now: Date = new Date()): Promise<Kpis> {
  const dayStart = berlinDayStart(now);
  const [recordsToday, approved, openTotal, noFlag, openByFlag] = await Promise.all([
    db.cmrRecord.count({ where: { capturedAt: { gte: dayStart } } }),
    db.cmrRecord.findMany({
      where: { reviewStatus: 'APPROVED', decidedAt: { gte: dayStart } },
      select: { capturedAt: true, decidedAt: true, decidedBy: true },
    }),
    db.cmrRecord.count({ where: { reviewStatus: 'NEEDS_REVIEW' } }),
    db.cmrRecord.count({ where: { reviewStatus: 'NEEDS_REVIEW', flagCodes: { isEmpty: true } } }),
    // ::int, because Postgres count is bigint and Prisma would return a BigInt that breaks JSON (T-02-16).
    db.$queryRaw<{ code: string; count: number }[]>`
      SELECT f AS code, count(*)::int AS count
      FROM "CmrRecord", unnest("flagCodes") AS f
      WHERE "reviewStatus" = 'NEEDS_REVIEW'
      GROUP BY f
      ORDER BY count DESC, f ASC`,
  ]);
  const decided = approved.flatMap((r) => (r.decidedAt ? [{ capturedAt: r.capturedAt, decidedAt: r.decidedAt }] : []));
  const autoApprovedToday = approved.filter((r) => r.decidedAt && r.decidedBy === 'system').length;
  return {
    dayStart: dayStart.toISOString(),
    recordsToday,
    medianMinutes: medianMinutes(decided),
    approvedToday: decided.length,
    autoApprovedToday,
    openTotal,
    noFlag,
    openByFlag: openByFlag.map((r) => ({ code: r.code, count: Number(r.count) })),
  };
}
