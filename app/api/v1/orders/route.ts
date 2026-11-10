import { Prisma } from '@/generated/prisma/client';
import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { getOrder } from '@/lib/api/v1/queries';
import { orderUpsertSchema } from '@/lib/api/v1/spec/orders-write';
import { loadIsoCountries } from '@/lib/data/loaders';
import { prisma } from '@/lib/db';

export const runtime = 'nodejs';

/**
 * Create or update an order by dsvOrderId (FR-API-02). 201 for a new order, 200 for an update.
 * Full-replace semantics for the optional fields. The POD state is not an input and is never
 * written here: the kernel derives it from the linked delivery proofs (FR-X-02).
 */
export const POST = defineRoute({ auth: 'api', body: orderUpsertSchema }, async ({ body }) => {
  const known = loadIsoCountries();
  const codes = [
    body.sender,
    body.consignee,
    body.carrier,
    body.takingOverPlace,
    body.deliveryPlace,
  ].map((p) => p.countryIso2);
  const unknown = [...new Set(codes.filter((c) => !known.has(c)))];
  if (unknown.length > 0)
    throw new ApiError(422, 'UNKNOWN_COUNTRY', 'Unknown country code', { codes: unknown });

  const data = {
    customerRef: body.customerRef ?? null,
    sender: body.sender,
    consignee: body.consignee,
    carrier: body.carrier,
    takingOverPlace: body.takingOverPlace,
    deliveryPlace: body.deliveryPlace,
    plannedPickupDate: new Date(body.plannedPickupDate),
    goods: body.goods,
    tractorPlate: body.tractorPlate ?? null,
    trailerPlate: body.trailerPlate ?? null,
    dangerousGoods: body.dangerousGoods,
    consigneeAcceptsDigital: body.consigneeAcceptsDigital,
    agreements: body.agreements ?? null,
    payments: body.payments ?? Prisma.JsonNull,
    cod: body.cod ?? Prisma.JsonNull,
  };

  const existed =
    (await prisma.order.findUnique({
      where: { dsvOrderId: body.dsvOrderId },
      select: { id: true },
    })) !== null;
  await prisma.order.upsert({
    where: { dsvOrderId: body.dsvOrderId },
    create: { dsvOrderId: body.dsvOrderId, ...data },
    update: data,
  });
  const order = await getOrder(body.dsvOrderId);
  return Response.json(order, {
    status: existed ? 200 : 201,
    headers: { 'Cache-Control': 'no-store' },
  });
});
