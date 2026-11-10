import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { revokeApiKey } from '@/lib/api/v1/key-admin';

export const runtime = 'nodejs';

const params = z.object({ id: z.string().min(1).max(100) });

export const POST = defineRoute({ auth: 'office:admin', csrf: true, params }, async ({ params: p }) => {
  const revoked = await revokeApiKey(p.id);
  return Response.json(revoked, { headers: { 'Cache-Control': 'no-store' } });
});
