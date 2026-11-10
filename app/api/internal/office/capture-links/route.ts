import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { createCaptureLink } from '@/lib/office/capture-links';

export const runtime = 'nodejs';

const body = z.object({
  label: z.string().trim().min(1).max(80),
  orderHint: z.string().trim().max(80).optional(),
});

export const POST = defineRoute({ auth: 'office:admin', csrf: true, body }, async ({ body: b }) => {
  const link = await createCaptureLink({ label: b.label, orderHint: b.orderHint || null });
  return Response.json(
    { token: link.token, label: link.label, url: link.url },
    { status: 201, headers: { 'Cache-Control': 'no-store' } },
  );
});
