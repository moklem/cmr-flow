import { defineRoute } from '@/lib/api/define-route';
import { webhookParamsSchema } from '@/lib/api/v1/spec/webhooks';
import { deleteSubscription } from '@/lib/webhooks/subscriptions';

export const runtime = 'nodejs';

/** Soft delete: a deleted subscription receives no new deliveries. */
export const DELETE = defineRoute(
  { auth: 'api', params: webhookParamsSchema },
  async ({ params }) => {
    const result = await deleteSubscription(params.id);
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  },
);
