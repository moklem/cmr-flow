import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { listEvents } from '@/lib/api/v1/queries';
import { cmrParamsSchema } from '@/lib/api/v1/spec/cmrs';

export const runtime = 'nodejs';

/** The hash-chained audit events of one CMR, oldest first. Actors are pseudonymous refs only. */
export const GET = defineRoute({ auth: 'api', params: cmrParamsSchema }, async ({ params }) => {
  const items = await listEvents(params.id);
  if (!items) throw new ApiError(404, 'NOT_FOUND', 'CMR not found');
  return Response.json({ items }, { headers: { 'Cache-Control': 'no-store' } });
});
