import sharp from 'sharp';
import { ApiError } from '@/lib/api/errors';

export const MAX_PAGES = 4;
export const MAX_PAGE_BYTES = 10 * 1024 * 1024;
/** Whole multipart body: four full pages plus 1 MB for the text fields and boundaries. */
export const MAX_REQUEST_BYTES = MAX_PAGES * MAX_PAGE_BYTES + 1024 * 1024;

// Render's 512 MB instance: no decoded-image cache, one libvips thread.
sharp.cache(false);
sharp.concurrency(1);

export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

/** MIME by magic bytes. The client-declared type is never trusted. */
export function sniffImageMime(bytes: Uint8Array): ImageMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  // RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

const FORMAT_MIME: Record<string, ImageMime> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/**
 * Validate one page: size, magic bytes, then a real decode of the header through sharp with a
 * pixel cap. Validation only; sharp output is discarded and the stored bytes stay untouched (D-10).
 * Returns the MIME derived from the bytes.
 */
export async function validatePage(bytes: Uint8Array): Promise<ImageMime> {
  if (bytes.length === 0) throw new ApiError(415, 'UNSUPPORTED_MEDIA', 'Empty file');
  if (bytes.length > MAX_PAGE_BYTES) {
    throw new ApiError(413, 'PAGE_TOO_LARGE', 'A page is larger than 10 MB');
  }
  const sniffed = sniffImageMime(bytes);
  if (!sniffed) throw new ApiError(415, 'UNSUPPORTED_MEDIA', 'Only JPEG, PNG or WebP images are accepted');
  try {
    const meta = await sharp(Buffer.from(bytes), { limitInputPixels: 50_000_000, failOn: 'error' }).metadata();
    const mime = meta.format ? FORMAT_MIME[meta.format] : undefined;
    if (!mime || mime !== sniffed) {
      throw new ApiError(415, 'UNSUPPORTED_MEDIA', 'Only JPEG, PNG or WebP images are accepted');
    }
    return mime;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(415, 'UNSUPPORTED_MEDIA', 'The file is not a readable image');
  }
}

/**
 * Read the request body chunk by chunk with a running byte count. Stops (and cancels the stream)
 * the moment the cap is exceeded, so a chunked or lying request cannot be buffered unbounded.
 * Returns a fresh Request over the collected bytes so `formData()` can parse it.
 */
export async function readCappedBody(request: Request, maxBytes: number): Promise<Request> {
  const headers = new Headers(request.headers);
  headers.delete('content-length');
  if (!request.body) {
    return new Request(request.url, { method: request.method, headers });
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'The upload is too large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new Request(request.url, { method: request.method, headers, body: merged });
}
