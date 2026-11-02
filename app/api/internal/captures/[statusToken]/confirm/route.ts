import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { loadCaptureStatus } from '@/lib/cmr/capture-status';
import { confirmBodySchema, confirmCapture } from '@/lib/cmr/confirm';

export const runtime = 'nodejs';

/**
 * Phone confirmation (FR-B-17). Anonymous capability: whoever holds the 32-byte statusToken can
 * confirm exactly once; the actor name and device id are recorded, not verified (T-01-57).
 * Returns the same document as the status poll.
 */
export const POST = defineRoute(
  {
    auth: 'none',
    params: z.object({ statusToken: z.string().min(1).max(200) }),
    body: confirmBodySchema,
  },
  async ({ params, body }) => {
    await confirmCapture(params.statusToken, body);
    return Response.json(await loadCaptureStatus(params.statusToken), { headers: { 'Cache-Control': 'no-store' } });
  },
);
