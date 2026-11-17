import { z } from 'zod';
import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { enforcePublicLookupLimit } from '@/lib/api/rate-limit';
import { resolveViewLink } from '@/lib/cmr/share-links';
import { prisma } from '@/lib/db';
import { storage } from '@/lib/storage';

export const runtime = 'nodejs';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'File not found');

/** Original page bytes, readable with a valid VIEW share token of the same record. */
export const GET = defineRoute(
  {
    auth: 'none',
    params: z.object({ token: z.string().min(1).max(200), fileId: z.string().min(1).max(100) }),
  },
  async ({ request, params }) => {
    enforcePublicLookupLimit(request, 'file');
    const link = await resolveViewLink(params.token);
    if (!link) throw notFound();
    const file = await prisma.fileRef.findFirst({
      where: { id: params.fileId, cmrId: link.cmrId },
      select: { blobId: true, mime: true },
    });
    if (!file) throw notFound();

    const bytes = await storage.get(file.blobId);
    return new Response(Buffer.from(bytes), {
      headers: {
        'Content-Type': file.mime,
        'Content-Length': String(bytes.byteLength),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=300',
      },
    });
  },
);
