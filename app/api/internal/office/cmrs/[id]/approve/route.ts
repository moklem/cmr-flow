import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { approveRecord } from '@/lib/cmr/review';

export const runtime = 'nodejs';

const params = z.object({ id: z.string().min(1).max(100) });
const body = z.object({ note: z.string().max(500).optional() });

export const POST = defineRoute({ auth: 'office', csrf: true, params, body }, async ({ params: p, body: b, user }) => {
  const result = await approveRecord(p.id, user, b.note);
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
});
