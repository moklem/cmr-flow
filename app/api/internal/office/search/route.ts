import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { searchRecords } from '@/lib/office/global-search';
import { SEARCH_MAX_CHARS, SEARCH_MIN_CHARS } from '@/lib/office/search-shared';

export const runtime = 'nodejs';

const query = z.object({ q: z.string().trim().min(SEARCH_MIN_CHARS).max(SEARCH_MAX_CHARS) });

/** Records-wide quick search for the office header: every status, every tab. */
export const GET = defineRoute({ auth: 'office', query }, async ({ query: q }) => {
  const result = await searchRecords(q.q);
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
});
