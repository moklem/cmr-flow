import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { getCmrFull } from '@/lib/api/v1/queries';
import { cmrParamsSchema } from '@/lib/api/v1/spec/cmrs';

export const runtime = 'nodejs';

/** One CMR: current fields, flags, route check, match, hashes and the file list (FR-API-02). */
export const GET = defineRoute({ auth: 'api', params: cmrParamsSchema }, async ({ params }) => {
  const cmr = await getCmrFull(params.id);
  if (!cmr) throw new ApiError(404, 'NOT_FOUND', 'CMR not found');
  return Response.json(cmr, { headers: { 'Cache-Control': 'no-store' } });
});
