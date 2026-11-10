import { defineRoute } from '@/lib/api/define-route';
import { webhookCreateSchema } from '@/lib/api/v1/spec/webhooks';
import { createSubscription, listSubscriptions } from '@/lib/webhooks/subscriptions';

export const runtime = 'nodejs';

/** Register a webhook subscription. The secret is shown only in this response (D-12). */
export const POST = defineRoute({ auth: 'api', body: webhookCreateSchema }, async ({ body }) => {
  const created = await createSubscription(body);
  return Response.json(created, { status: 201, headers: { 'Cache-Control': 'no-store' } });
});

/** Active subscriptions without their secrets. */
export const GET = defineRoute({ auth: 'api' }, async () => {
  const items = await listSubscriptions();
  return Response.json({ items }, { headers: { 'Cache-Control': 'no-store' } });
});
