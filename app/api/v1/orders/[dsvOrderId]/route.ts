import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { getOrder } from '@/lib/api/v1/queries';
import { orderParamsSchema } from '@/lib/api/v1/spec/orders';

export const runtime = 'nodejs';

/** An order with its podStatus and the ids of the CMR records linked to it (FR-API-02). */
export const GET = defineRoute({ auth: 'api', params: orderParamsSchema }, async ({ params }) => {
  const order = await getOrder(params.dsvOrderId);
  if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'No order with this dsvOrderId');
  return Response.json(order, { headers: { 'Cache-Control': 'no-store' } });
});
