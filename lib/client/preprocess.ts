// Browser-only photo preparation (FR-B-07): fix orientation, cap the long side, re-encode as JPEG,
// and take a small grayscale sample for the quality check. Original bytes are never uploaded from
// here; the prepared file is what the phone sends (server-side originals stay byte-identical to it).
import { QUALITY_SAMPLE_LONG_SIDE } from './quality-thresholds';
import { toGray } from './quality';

export const MAX_LONG_SIDE = 2400;
const JPEG_QUALITY = 0.85;

export type PreprocessResult = {
  file: File;
  width: number;
  height: number;
  /** Orientation-corrected size of the photo as taken. */
  originalWidth: number;
  originalHeight: number;
  gray: Uint8ClampedArray;
  grayW: number;
  grayH: number;
};

type Decoded = { source: CanvasImageSource; width: number; height: number; release: () => void };

async function decode(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch {
      // Older Safari rejects the options bag or the format: fall back to <img>, which applies
      // EXIF orientation by default (Safari 13.1+, Chrome 81+).
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('canvas 2d context unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

/** Frees the pixel buffer right away; old Android and iOS hold on to canvas memory otherwise. */
function release(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

function toJpegBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('JPEG encoding failed'))),
      'image/jpeg',
      JPEG_QUALITY,
    );
  });
}

/**
 * One page at a time (callers must not run this in parallel: memory). Regular <canvas>, because
 * OffscreenCanvas only arrives in Safari 16.4.
 */
export async function preprocessImage(file: File): Promise<PreprocessResult> {
  const decoded = await decode(file);
  try {
    const originalWidth = decoded.width;
    const originalHeight = decoded.height;
    const scale = Math.min(1, MAX_LONG_SIDE / Math.max(originalWidth, originalHeight));
    const width = Math.max(1, Math.round(originalWidth * scale));
    const height = Math.max(1, Math.round(originalHeight * scale));

    // Below half size a single draw aliases thin handwriting: go through an intermediate at 2x.
    let source: CanvasImageSource = decoded.source;
    let intermediate: HTMLCanvasElement | null = null;
    if (scale < 0.5) {
      const mid = makeCanvas(width * 2, height * 2);
      mid.ctx.drawImage(source, 0, 0, width * 2, height * 2);
      intermediate = mid.canvas;
      source = mid.canvas;
    }

    const out = makeCanvas(width, height);
    out.ctx.drawImage(source, 0, 0, width, height);
    if (intermediate) release(intermediate);

    const blob = await toJpegBlob(out.canvas);

    const sampleScale = Math.min(1, QUALITY_SAMPLE_LONG_SIDE / Math.max(width, height));
    const grayW = Math.max(1, Math.round(width * sampleScale));
    const grayH = Math.max(1, Math.round(height * sampleScale));
    const sample = makeCanvas(grayW, grayH);
    sample.ctx.drawImage(out.canvas, 0, 0, grayW, grayH);
    const gray = toGray(sample.ctx.getImageData(0, 0, grayW, grayH).data, grayW, grayH);
    release(sample.canvas);
    release(out.canvas);

    // The original name is kept: the mock extraction scenario hook reads it (D-05).
    return {
      file: new File([blob], file.name, { type: 'image/jpeg', lastModified: Date.now() }),
      width,
      height,
      originalWidth,
      originalHeight,
      gray,
      grayW,
      grayH,
    };
  } finally {
    decoded.release();
  }
}
