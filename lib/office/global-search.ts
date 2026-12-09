import { prisma } from '@/lib/db';
import type { PrismaClient } from '@/generated/prisma/client';
import { SEARCH_MAX_CHARS, SEARCH_MIN_CHARS, type SearchHit } from '@/lib/office/search-shared';

/**
 * Records-wide search for the office header (and the "q" filter of the records list). It looks in
 * every record, whatever its status or tab: receipt number, order number (also the linked DSV order,
 * and ignoring dashes and spaces), consignee, delivery city, the plates and every text value read
 * from or typed into the CMR (extraction and draft). JSON is searched by its string values only, so
 * a field name such as "consignee" never matches by accident.
 */


/** Escape the LIKE wildcards so a typed "%" or "_" is searched literally. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Letters and digits only, upper case: "dsv-rd 2026/100011" and "DSVRD2026100011" compare equal. */
export function compactKey(q: string): string {
  return q.toUpperCase().replace(/[^A-Z0-9]+/g, '');
}

/**
 * Ids of every record that matches, newest first. `limit` bounds the work; the caller asks for one
 * more than it shows to know whether there is more.
 */
export async function findMatchingRecordIds(
  q: string,
  limit: number,
  db: PrismaClient = prisma,
): Promise<string[]> {
  const term = q.trim().slice(0, SEARCH_MAX_CHARS);
  if (!term) return [];
  const like = likePattern(term);
  const key = compactKey(term);
  // The compact comparison only makes sense for a term with letters or digits in it.
  const compactLike = key.length >= SEARCH_MIN_CHARS ? `%${key}%` : null;

  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT c."id"
    FROM "CmrRecord" c
    LEFT JOIN "Order" o ON o."id" = c."orderId"
    WHERE c."publicId" ILIKE ${like}
       OR c."orderRef" ILIKE ${like}
       OR c."consigneeName" ILIKE ${like}
       OR c."deliveryCity" ILIKE ${like}
       OR o."dsvOrderId" ILIKE ${like}
       OR o."tractorPlate" ILIKE ${like}
       OR o."trailerPlate" ILIKE ${like}
       OR (${compactLike}::text IS NOT NULL AND (
            regexp_replace(upper(c."publicId"), '[^A-Z0-9]+', '', 'g') LIKE ${compactLike}
         OR regexp_replace(upper(coalesce(c."orderRef", '')), '[^A-Z0-9]+', '', 'g') LIKE ${compactLike}
         OR regexp_replace(upper(coalesce(o."dsvOrderId", '')), '[^A-Z0-9]+', '', 'g') LIKE ${compactLike}
       ))
       OR EXISTS (
            SELECT 1 FROM jsonb_path_query(c."extraction", 'lax $.** ? (@.type() == "string")') AS v
            WHERE (v #>> '{}') ILIKE ${like}
       )
       OR EXISTS (
            SELECT 1 FROM jsonb_path_query(c."draft", 'lax $.** ? (@.type() == "string")') AS v
            WHERE (v #>> '{}') ILIKE ${like}
       )
    ORDER BY c."createdAt" DESC, c."id" DESC
    LIMIT ${limit}`;
  return rows.map((r) => r.id);
}

const RESULT_SELECT = {
  id: true,
  publicId: true,
  origin: true,
  orderRef: true,
  consigneeName: true,
  deliveryCity: true,
  reviewStatus: true,
  createdAt: true,
} as const;


/** Quick results for the dropdown: at most `limit` records plus the information whether there are more. */
export async function searchRecords(
  q: string,
  limit = 8,
  db: PrismaClient = prisma,
): Promise<{ hits: SearchHit[]; hasMore: boolean }> {
  const ids = await findMatchingRecordIds(q, limit + 1, db);
  if (ids.length === 0) return { hits: [], hasMore: false };
  const rows = await db.cmrRecord.findMany({ where: { id: { in: ids.slice(0, limit) } }, select: RESULT_SELECT });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const hits = ids
    .slice(0, limit)
    .map((id) => byId.get(id))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  return { hits, hasMore: ids.length > limit };
}
