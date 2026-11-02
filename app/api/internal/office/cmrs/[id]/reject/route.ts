import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { rejectRecord } from '@/lib/cmr/review';

export const runtime = 'nodejs';

const params = z.object({ id: z.string().min(1).max(100) });
// Length is checked after trimming inside rejectRecord (422 REASON_REQUIRED); the upper bound also
// stops oversized bodies here.
const body = z.object({ reason: z.string().max(2000) });

export const POST = defineRoute({ auth: 'office', csrf: true, params, body }, async ({ params: p, body: b, user }) => {
  const result = await rejectRecord(p.id, user, b.reason);
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
});
