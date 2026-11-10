import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { cmrExists } from '@/lib/api/v1/queries';
import { serializeVerify } from '@/lib/api/v1/serialize';
import { cmrParamsSchema } from '@/lib/api/v1/spec/cmrs';
import { verifyRecord } from '@/lib/cmr/chain-loader';

export const runtime = 'nodejs';

/** Re-checks the hash chain, versions and stored pages of one CMR (superset of SPEC 13). */
export const GET = defineRoute({ auth: 'api', params: cmrParamsSchema }, async ({ params }) => {
  if (!(await cmrExists(params.id))) throw new ApiError(404, 'NOT_FOUND', 'CMR not found');
  const verdict = await verifyRecord(params.id);
  return Response.json(serializeVerify(verdict), { headers: { 'Cache-Control': 'no-store' } });
});
