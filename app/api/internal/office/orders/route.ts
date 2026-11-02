import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { searchOrders } from '@/lib/cmr/order-search';
import { toOrderLike } from '@/lib/validation/match';
import { prisma } from '@/lib/db';

export const runtime = 'nodejs';

// The order table is small (seeded demo orders). A bounded read and an in-memory ranking keep the
// search free of SQL extensions (no pg_trgm); the cap bounds the work per request (T-01-56).
const MAX_ORDERS_SCANNED = 500;

const query = z.object({ q: z.string().trim().min(1).max(100) });

export const GET = defineRoute({ auth: 'office', query }, async ({ query: q }) => {
  const rows = await prisma.order.findMany({
    orderBy: [{ plannedPickupDate: 'desc' }, { dsvOrderId: 'asc' }],
    take: MAX_ORDERS_SCANNED,
    select: {
      id: true,
      dsvOrderId: true,
      plannedPickupDate: true,
      consignee: true,
      sender: true,
      deliveryPlace: true,
      tractorPlate: true,
      trailerPlate: true,
      goods: true,
    },
  });
  const orders = rows.map((r) => {
    const like = toOrderLike(r);
    return {
      id: like.id,
      dsvOrderId: like.dsvOrderId,
      consigneeName: like.consigneeName,
      senderName: like.senderName,
      deliveryCity: like.deliveryCity,
      plannedPickupDate: like.plannedPickupDate,
    };
  });
  const results = searchOrders(q.q, orders).map((o) => ({
    id: o.id,
    dsvOrderId: o.dsvOrderId,
    consigneeName: o.consigneeName,
    deliveryCity: o.deliveryCity,
    plannedPickupDate: o.plannedPickupDate.toISOString(),
    score: Math.round(o.score * 100) / 100,
  }));
  return Response.json(results, { headers: { 'Cache-Control': 'no-store' } });
});
