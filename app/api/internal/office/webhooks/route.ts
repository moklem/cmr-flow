import { defineRoute } from '@/lib/api/define-route';
import { webhookCreateSchema } from '@/lib/api/v1/spec/webhooks';
import { createSubscription } from '@/lib/webhooks/subscriptions';

export const runtime = 'nodejs';

/** Same service as POST /api/v1/webhooks; the secret is in this response only. */
export const POST = defineRoute({ auth: 'office:admin', csrf: true, body: webhookCreateSchema }, async ({ body }) => {
  const created = await createSubscription(body);
  return Response.json(created, { status: 201, headers: { 'Cache-Control': 'no-store' } });
});
