import { defineRoute } from '@/lib/api/define-route';
import { handleRouteCheck } from '@/lib/api/v1/route-check';
import { routeCheckRequestSchema } from '@/lib/api/v1/spec/route-check';
import { defaultCheckDeps } from '@/lib/route/check';

export const runtime = 'nodejs';

/** Stateless, advisory route check (FR-R-07). Writes no record, event, version or order. */
export const POST = defineRoute(
  { auth: 'api', body: routeCheckRequestSchema },
  async ({ body }) => {
    const result = await handleRouteCheck(body, defaultCheckDeps());
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  },
);
