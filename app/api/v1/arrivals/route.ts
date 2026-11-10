import { defineRoute } from '@/lib/api/define-route';
import { arrivalCreateSchema } from '@/lib/arrivals/schema';
import { createArrival } from '@/lib/office/arrivals';

export const runtime = 'nodejs';

/**
 * Create the individual QR code of one truck visit (arrival at a terminal). This is the integration
 * point for the gate system: it sends the order number and the terminal (and gate) it assigned and
 * gets back the link and the QR code to show to the driver. The key name is recorded as the creator.
 */
export const POST = defineRoute({ auth: 'api', body: arrivalCreateSchema }, async ({ body, apiKey }) => {
  const arrival = await createArrival(body, `api:${apiKey.name}`);
  return Response.json(arrival, { status: 201, headers: { 'Cache-Control': 'no-store' } });
});
