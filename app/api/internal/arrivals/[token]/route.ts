import { z } from 'zod';
import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { enforcePublicLookupLimit } from '@/lib/api/rate-limit';
import { findUsableArrival } from '@/lib/office/arrivals';

export const runtime = 'nodejs';

/**
 * What the driver page shows: where to go and for which order. Public like the capture link check:
 * the unguessable token is the credential. Unknown, revoked and expired answer the same 404.
 */
export const GET = defineRoute(
  { auth: 'none', params: z.object({ token: z.string().min(1).max(200) }) },
  async ({ request, params }) => {
    enforcePublicLookupLimit(request, 'lookup');
    const arrival = await findUsableArrival(params.token);
    if (!arrival) throw new ApiError(404, 'ARRIVAL_INVALID', 'This arrival code is not valid');
    return Response.json(
      { dsvOrderId: arrival.dsvOrderId, terminal: arrival.terminal, gate: arrival.gate },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  },
);
