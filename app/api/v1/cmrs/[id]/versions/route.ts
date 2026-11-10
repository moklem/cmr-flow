import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { listVersions } from '@/lib/api/v1/queries';
import { cmrParamsSchema } from '@/lib/api/v1/spec/cmrs';

export const runtime = 'nodejs';

/** All versions of one CMR, oldest first, with their dataHash. */
export const GET = defineRoute({ auth: 'api', params: cmrParamsSchema }, async ({ params }) => {
  const items = await listVersions(params.id);
  if (!items) throw new ApiError(404, 'NOT_FOUND', 'CMR not found');
  return Response.json({ items }, { headers: { 'Cache-Control': 'no-store' } });
});
