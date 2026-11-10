import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { getFile } from '@/lib/api/v1/queries';
import { cmrFileParamsSchema } from '@/lib/api/v1/spec/cmrs';
import { storage } from '@/lib/storage';

export const runtime = 'nodejs';

/**
 * The stored bytes of one file of this CMR. A file that belongs to another record is a 404 (T-02-36).
 * Served as an attachment with the stored mime and nosniff, so stored content can never run in a
 * browser (T-02-40).
 */
export const GET = defineRoute({ auth: 'api', params: cmrFileParamsSchema }, async ({ params }) => {
  const file = await getFile(params.id, params.fileId);
  if (!file) throw new ApiError(404, 'NOT_FOUND', 'File not found');
  const bytes = await storage.get(file.blobId);
  return new Response(Buffer.from(bytes), {
    headers: {
      'Content-Type': file.mime,
      'Content-Length': String(bytes.byteLength),
      'Content-Disposition': 'attachment',
      'X-Content-Type-Options': 'nosniff',
      ETag: `"${file.sha256}"`,
      'Cache-Control': 'no-store',
    },
  });
});
