import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { deleteSubscription } from '@/lib/webhooks/subscriptions';

export const runtime = 'nodejs';

const params = z.object({ id: z.string().min(1).max(100) });

/** Soft delete: the delivery log stays joinable. */
export const DELETE = defineRoute({ auth: 'office:admin', csrf: true, params }, async ({ params: p }) => {
  const result = await deleteSubscription(p.id);
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
});
