import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { revokeArrival } from '@/lib/office/arrivals';

export const runtime = 'nodejs';

const params = z.object({ token: z.string().min(1).max(200) });

/** Admin or clerk: a revoked QR code stops working at once. */
export const POST = defineRoute({ auth: 'office', csrf: true, params }, async ({ params: p }) => {
  const arrival = await revokeArrival(p.token);
  return Response.json(
    { token: arrival.token, revokedAt: arrival.revokedAt.toISOString() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
});
