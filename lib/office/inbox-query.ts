import { z } from 'zod';
import { prisma } from '@/lib/db';
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import { FLAG_SEVERITY, type FlagCode } from '@/lib/validation/types';

export const INBOX_STATUSES = ['NEEDS_REVIEW', 'APPROVED', 'REJECTED', 'PROCESSING', 'ALL'] as const;
export const INBOX_ORIGINS = ['PAPER', 'DIGITAL'] as const;
export const INBOX_MOMENTS = ['DELIVERY_POD', 'PICKUP', 'TERMINAL_ARRIVAL'] as const;
export const DEFAULT_TAKE = 50;
export const MAX_TAKE = 200;

const FLAG_CODES = Object.keys(FLAG_SEVERITY) as [FlagCode, ...FlagCode[]];
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// Each filter falls back on its own: a mangled URL parameter must never break the whole page.
const filterSchema = z.object({
  status: z.enum(INBOX_STATUSES).catch('NEEDS_REVIEW').default('NEEDS_REVIEW'),
  flag: z.enum(FLAG_CODES).optional().catch(undefined),
  origin: z.enum(INBOX_ORIGINS).optional().catch(undefined),
  moment: z.enum(INBOX_MOMENTS).optional().catch(undefined),
  from: isoDay.optional().catch(undefined),
  to: isoDay.optional().catch(undefined),
  q: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v) => (v ? v : undefined))
    .catch(undefined),
  take: z.coerce.number().int().min(1).max(MAX_TAKE).catch(DEFAULT_TAKE).default(DEFAULT_TAKE),
});

export type InboxFilters = z.infer<typeof filterSchema>;

type RawParams = URLSearchParams | Record<string, string | string[] | undefined>;

/** Parse inbox filters from URL search params. The default is the review queue (FR-O-02). */
export function parseInboxFilters(params: RawParams): InboxFilters {
  const get = (key: string): string | undefined => {
    if (params instanceof URLSearchParams) return params.get(key) ?? undefined;
    const v = params[key];
    return Array.isArray(v) ? v[0] : v;
  };
  return filterSchema.parse({
    status: get('status'),
    flag: get('flag'),
    origin: get('origin'),
    moment: get('moment'),
    from: get('from'),
    to: get('to'),
    q: get('q'),
    take: get('take'),
  });
}

/** True when the filters differ from the default view (drives the "Clear filters" button). */
export function hasActiveFilters(f: InboxFilters): boolean {
  return f.status !== 'NEEDS_REVIEW' || !!(f.flag || f.origin || f.moment || f.from || f.to || f.q);
}

// Projection columns only. No extraction JSON, no raw data, no blobs (RESEARCH Pitfall 13).
const INBOX_SELECT = {
  id: true,
  publicId: true,
  origin: true,
  captureMoment: true,
  orderRef: true,
  consigneeName: true,
  deliveryCity: true,
  createdAt: true,
  reviewStatus: true,
  // Who approved (system = automatic rule, SPEC 24.15) and with which match score, for the status chip.
  decidedBy: true,
  matchScore: true,
  flagCodes: true,
  // Stored verdict column (not the routeCheck JSON), for the route chip (D-07).
  routeVerdict: true,
  // For the non-binding "No flags" hint only.
  pipelineState: true,
} satisfies Prisma.CmrRecordSelect;

type InboxDbRow = Prisma.CmrRecordGetPayload<{ select: typeof INBOX_SELECT }>;
export type InboxRow = Omit<InboxDbRow, 'pipelineState'> & {
  /**
   * Review item that was read completely and carries no flag at all. A calm hint for the clerk,
   * never a decision: the system approves only by the automatic rule (SPEC 24.15).
   */
  noFlags: boolean;
};

function buildWhere(f: InboxFilters): Prisma.CmrRecordWhereInput {
  const where: Prisma.CmrRecordWhereInput = {};
  if (f.status !== 'ALL') where.reviewStatus = f.status;
  if (f.flag) where.flagCodes = { has: f.flag };
  if (f.origin) where.origin = f.origin;
  if (f.moment) where.captureMoment = f.moment;
  if (f.from || f.to) {
    const range: Prisma.DateTimeFilter = {};
    if (f.from) range.gte = new Date(`${f.from}T00:00:00.000Z`);
    if (f.to) {
      // inclusive end day
      range.lt = new Date(new Date(`${f.to}T00:00:00.000Z`).getTime() + 24 * 60 * 60 * 1000);
    }
    where.createdAt = range;
  }
  if (f.q) {
    where.OR = [
      { publicId: { contains: f.q, mode: 'insensitive' } },
      { orderRef: { contains: f.q, mode: 'insensitive' } },
      { consigneeName: { contains: f.q, mode: 'insensitive' } },
    ];
  }
  return where;
}

export async function queryInbox(
  filters: InboxFilters,
  db: PrismaClient = prisma,
): Promise<{ rows: InboxRow[]; hasMore: boolean }> {
  const rows = await db.cmrRecord.findMany({
    where: buildWhere(filters),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: filters.take + 1,
    select: INBOX_SELECT,
  });
  const out: InboxRow[] = rows.slice(0, filters.take).map(({ pipelineState, ...row }) => ({
    ...row,
    noFlags: row.reviewStatus === 'NEEDS_REVIEW' && pipelineState === 'DONE' && row.flagCodes.length === 0,
  }));
  return { rows: out, hasMore: rows.length > filters.take };
}
