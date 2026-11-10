import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { revokeCaptureLink } from '@/lib/office/capture-links';

export const runtime = 'nodejs';

const params = z.object({ token: z.string().min(1).max(200) });

export const POST = defineRoute({ auth: 'office:admin', csrf: true, params }, async ({ params: p }) => {
  const link = await revokeCaptureLink(p.token);
  return Response.json(
    { token: link.token, label: link.label, revokedAt: link.revokedAt.toISOString() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
});
