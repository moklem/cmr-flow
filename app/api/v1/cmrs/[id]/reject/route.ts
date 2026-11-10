import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { getCmrFull } from '@/lib/api/v1/queries';
import { rejectBodySchema } from '@/lib/api/v1/spec/actions';
import { cmrParamsSchema } from '@/lib/api/v1/spec/cmrs';
import { rejectRecord } from '@/lib/cmr/review';

export const runtime = 'nodejs';

/** Reject a record with an API key; a reason of 3 to 500 characters is required (FR-API-02, D-13). */
export const POST = defineRoute(
  { auth: 'api', params: cmrParamsSchema, body: rejectBodySchema },
  async ({ params, body, apiKey }) => {
    await rejectRecord(params.id, { username: apiKey.name, kind: 'api_client' }, body.reason);
    const cmr = await getCmrFull(params.id);
    if (!cmr) throw new ApiError(404, 'NOT_FOUND', 'CMR not found');
    return Response.json(cmr, { headers: { 'Cache-Control': 'no-store' } });
  },
);
