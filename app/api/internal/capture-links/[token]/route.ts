import { z } from 'zod';
import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { enforcePublicLookupLimit } from '@/lib/api/rate-limit';
import { prisma } from '@/lib/db';
import { isCaptureLinkUsable } from '@/lib/office/capture-links';

export const runtime = 'nodejs';

export const GET = defineRoute(
  { auth: 'none', params: z.object({ token: z.string().min(1).max(200) }) },
  async ({ request, params }) => {
    enforcePublicLookupLimit(request, 'lookup');
    const link = await prisma.captureLink.findUnique({ where: { token: params.token } });
    if (!link || !isCaptureLinkUsable(link)) {
      throw new ApiError(404, 'CAPTURE_LINK_INVALID', 'This capture link is not valid');
    }
    return Response.json(
      { label: link.label, orderHint: link.orderHint },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  },
);
