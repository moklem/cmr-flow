import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { linkOrder } from '@/lib/cmr/office-edit';

export const runtime = 'nodejs';

const params = z.object({ id: z.string().min(1).max(100) });
const body = z.object({ orderId: z.string().min(1).max(100) });

export const POST = defineRoute({ auth: 'office', csrf: true, params, body }, async ({ params: p, body: b, user }) => {
  const result = await linkOrder(p.id, user, b.orderId);
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
});
