import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { enforcePublicLookupLimit } from '@/lib/api/rate-limit';
import { loadCaptureStatus } from '@/lib/cmr/capture-status';

export const runtime = 'nodejs';

/**
 * Poll endpoint of the phone (FR-B-16). The key is the 32-byte statusToken, never the publicId.
 * Returns no actor names and is never cached (T-01-38).
 */
export const GET = defineRoute(
  { auth: 'none', params: z.object({ statusToken: z.string().min(1).max(200) }) },
  async ({ request, params }) => {
    enforcePublicLookupLimit(request, 'status');
    return Response.json(await loadCaptureStatus(params.statusToken), { headers: { 'Cache-Control': 'no-store' } });
  },
);
