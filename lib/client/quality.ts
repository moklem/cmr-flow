// Pure photo-quality functions (FR-B-06): no DOM, so they run in Vitest and in the browser.
import {
  BLUR_MIN_VARIANCE,
  BRIGHT_MIN_LUMA,
  DARK_MAX_LUMA,
  MIN_SHORT_SIDE,
} from './quality-thresholds';

export type QualityReason = 'blurry' | 'dark' | 'bright' | 'small';

export type QualityResult = {
  ok: boolean;
  reasons: QualityReason[];
  metrics: { variance: number; luminance: number; shortSide: number };
};

/** RGBA to one gray byte per pixel with Rec. 601 weights. */
export function toGray(rgba: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = 0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!;
  }
  return out;
}

/** Variance of the 3x3 Laplacian (0,1,0 / 1,-4,1 / 0,1,0) over the interior pixels. */
export function laplacianVariance(gray: Uint8ClampedArray, w: number, h: number): number {
  if (w < 3 || h < 3) return 0;
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = gray[i - w]! + gray[i + w]! + gray[i - 1]! + gray[i + 1]! - 4 * gray[i]!;
      sum += v;
      sumSq += v * v;
      n++;
    }
  }
  const mean = sum / n;
  return Math.max(0, sumSq / n - mean * mean);
}

export function meanLuminance(gray: Uint8ClampedArray): number {
  if (gray.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < gray.length; i++) sum += gray[i]!;
  return sum / gray.length;
}

/**
 * `gray`/`w`/`h` are the downscaled sample (about 1024 px long side); `originalWidth` and
 * `originalHeight` are the orientation-corrected dimensions of the photo as taken.
 * Reasons are ordered by what the user can fix first: size, then light, then focus.
 */
export function assessQuality(input: {
  gray: Uint8ClampedArray;
  w: number;
  h: number;
  originalWidth: number;
  originalHeight: number;
}): QualityResult {
  const variance = laplacianVariance(input.gray, input.w, input.h);
  const luminance = meanLuminance(input.gray);
  const shortSide = Math.min(input.originalWidth, input.originalHeight);
  const reasons: QualityReason[] = [];
  if (shortSide < MIN_SHORT_SIDE) reasons.push('small');
  if (luminance < DARK_MAX_LUMA) reasons.push('dark');
  if (luminance > BRIGHT_MIN_LUMA) reasons.push('bright');
  if (variance < BLUR_MIN_VARIANCE) reasons.push('blurry');
  return { ok: reasons.length === 0, reasons, metrics: { variance, luminance, shortSide } };
}
