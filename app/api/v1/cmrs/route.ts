import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { decodeCursor } from '@/lib/api/v1/cursor';
import { listCmrs } from '@/lib/api/v1/queries';
import { cmrListQuerySchema } from '@/lib/api/v1/spec/cmrs';
import { createCmrBodySchema } from '@/lib/api/v1/spec/actions';

export const runtime = 'nodejs';

/** Changes feed of CMR records: (updatedAt asc, id asc), opaque cursor, limit up to 100 (D-22). */
export const GET = defineRoute({ auth: 'api', query: cmrListQuerySchema }, async ({ query }) => {
  const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
  if (cursor === null) throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid cursor');
  const result = await listCmrs({
    limit: query.limit,
    cursor,
    since: query.since,
    status: query.status,
    flag: query.flag,
    origin: query.origin,
    dsvOrderId: query.dsvOrderId,
  });
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
});

/** Planned (D-22): creating a digital CMR from an order arrives with Module A in Phase 3. */
export const POST = defineRoute({ auth: 'api', body: createCmrBodySchema }, async () => {
  throw new ApiError(501, 'NOT_IMPLEMENTED', 'Creating a digital CMR through the API arrives with Module A', {
    plannedPhase: 3,
  });
});
