import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { getCmrFull } from '@/lib/api/v1/queries';
import { approveBodySchema } from '@/lib/api/v1/spec/actions';
import { cmrParamsSchema } from '@/lib/api/v1/spec/cmrs';
import { approveRecord } from '@/lib/cmr/review';

export const runtime = 'nodejs';

/**
 * Approve a record with an API key (FR-API-02, D-13). Same path and rules as a clerk: blocking flags
 * refuse, no override parameter, no scopes. The audit event carries the key name with kind api_client.
 * The body is optional ({note?}); an empty body counts as {}.
 */
export const POST = defineRoute(
  { auth: 'api', params: cmrParamsSchema },
  async ({ request, params, apiKey }) => {
    const text = (await request.text()).trim();
    let raw: unknown = {};
    if (text) {
      try {
        raw = JSON.parse(text);
      } catch {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Request body must be valid JSON');
      }
    }
    const { note } = approveBodySchema.parse(raw);
    await approveRecord(params.id, { username: apiKey.name, kind: 'api_client' }, note);
    const cmr = await getCmrFull(params.id);
    if (!cmr) throw new ApiError(404, 'NOT_FOUND', 'CMR not found');
    return Response.json(cmr, { headers: { 'Cache-Control': 'no-store' } });
  },
);
