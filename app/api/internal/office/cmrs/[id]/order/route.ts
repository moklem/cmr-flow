import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { linkOrder } from '@/lib/cmr/office-edit';
import { scheduleRouteCheck } from '@/lib/route/record';

export const runtime = 'nodejs';

const params = z.object({ id: z.string().min(1).max(100) });
const body = z.object({ orderId: z.string().min(1).max(100) });

export const POST = defineRoute({ auth: 'office', csrf: true, params, body }, async ({ params: p, body: b, user }) => {
  const result = await linkOrder(p.id, user, b.orderId);
  // A changed link starts a route check on the route queue (D-05); the enqueue never fails the link.
  if (result.changed) await scheduleRouteCheck(p.id, 'linked', result.orderId);
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
});
