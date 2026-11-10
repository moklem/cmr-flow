import { defineRoute } from '@/lib/api/define-route';
import { arrivalCreateSchema } from '@/lib/arrivals/schema';
import { createArrival } from '@/lib/office/arrivals';

export const runtime = 'nodejs';

/** Back-office form (admin or clerk): creates the individual QR code of one truck visit. */
export const POST = defineRoute({ auth: 'office', csrf: true, body: arrivalCreateSchema }, async ({ body, user }) => {
  const arrival = await createArrival(body, `office:${user.username}`);
  return Response.json(
    {
      token: arrival.token,
      url: arrival.url,
      dsvOrderId: arrival.dsvOrderId,
      terminal: arrival.terminal,
      gate: arrival.gate,
      orderKnown: arrival.orderKnown,
    },
    { status: 201, headers: { 'Cache-Control': 'no-store' } },
  );
});
