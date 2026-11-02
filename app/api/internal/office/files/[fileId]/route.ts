import { z } from 'zod';
import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { prisma } from '@/lib/db';
import { storage } from '@/lib/storage';

export const runtime = 'nodejs';

/**
 * Original page bytes for the back office. Needs a valid office session (T-01-49); the field-side
 * route needs a VIEW token of the same record instead.
 */
export const GET = defineRoute(
  { auth: 'office', params: z.object({ fileId: z.string().min(1).max(100) }) },
  async ({ params }) => {
    const file = await prisma.fileRef.findUnique({
      where: { id: params.fileId },
      select: { blobId: true, mime: true },
    });
    if (!file) throw new ApiError(404, 'NOT_FOUND', 'File not found');

    const bytes = await storage.get(file.blobId);
    return new Response(Buffer.from(bytes), {
      headers: {
        'Content-Type': file.mime,
        'Content-Length': String(bytes.byteLength),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  },
);
