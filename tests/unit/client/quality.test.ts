import { describe, expect, it } from 'vitest';
import {
  assessQuality,
  laplacianVariance,
  meanLuminance,
  toGray,
} from '@/lib/client/quality';
import { BLUR_MIN_VARIANCE, BRIGHT_MIN_LUMA, DARK_MAX_LUMA } from '@/lib/client/quality-thresholds';

function checkerboard(size: number, square: number, lo = 30, hi = 220): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      out[y * size + x] = (Math.floor(x / square) + Math.floor(y / square)) % 2 === 0 ? lo : hi;
    }
  }
  return out;
}

/** 3x3 box blur with edge clamping. */
function boxBlur(src: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const yy = Math.min(h - 1, Math.max(0, y + dy));
          const xx = Math.min(w - 1, Math.max(0, x + dx));
          sum += src[yy * w + xx]!;
        }
      }
      out[y * w + x] = sum / 9;
    }
  }
  return out;
}

const filled = (n: number, v: number) => new Uint8ClampedArray(n).fill(v);

describe('toGray', () => {
  it('uses Rec. 601 weights', () => {
    const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
    const gray = toGray(rgba, 4, 1);
    expect(Array.from(gray)).toEqual([
      Math.round(0.299 * 255),
      Math.round(0.587 * 255),
      Math.round(0.114 * 255),
      255,
    ]);
  });
});

describe('laplacianVariance', () => {
  it('is much higher for a sharp checkerboard than for the same image blurred 5 times', () => {
    const size = 256;
    const sharp = checkerboard(size, 8);
    let blurred = sharp;
    for (let i = 0; i < 5; i++) blurred = boxBlur(blurred, size, size);
    const sharpVar = laplacianVariance(sharp, size, size);
    const blurVar = laplacianVariance(blurred, size, size);
    expect(blurVar).toBeGreaterThan(0);
    expect(sharpVar / blurVar).toBeGreaterThan(10);
  });

  it('is 0 for a flat image and for images smaller than the kernel', () => {
    expect(laplacianVariance(filled(100, 128), 10, 10)).toBe(0);
    expect(laplacianVariance(filled(4, 128), 2, 2)).toBe(0);
  });
});

describe('meanLuminance', () => {
  it('is 0 for black and 255 for white', () => {
    expect(meanLuminance(filled(64, 0))).toBe(0);
    expect(meanLuminance(filled(64, 255))).toBe(255);
  });
});

describe('assessQuality', () => {
  const size = 256;
  const sharp = checkerboard(size, 8);
  const base = { gray: sharp, w: size, h: size, originalWidth: 3000, originalHeight: 4000 };

  it('passes a sharp, normally lit, large photo', () => {
    const result = assessQuality(base);
    expect(result.reasons).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.metrics.shortSide).toBe(3000);
  });

  it("flags 'small' when the original short side is under 1000", () => {
    expect(assessQuality({ ...base, originalWidth: 900, originalHeight: 2000 }).reasons).toEqual(['small']);
  });

  it("flags 'dark' below DARK_MAX_LUMA", () => {
    const dark = checkerboard(size, 8, 0, DARK_MAX_LUMA - 10);
    const r = assessQuality({ ...base, gray: dark });
    expect(r.reasons).toEqual(['dark']);
    expect(r.ok).toBe(false);
  });

  it("flags 'bright' above BRIGHT_MIN_LUMA", () => {
    // 1 px checks keep the Laplacian variance high, so only the brightness rule fires.
    const bright = checkerboard(size, 1, BRIGHT_MIN_LUMA + 1, 255);
    expect(assessQuality({ ...base, gray: bright }).reasons).toEqual(['bright']);
  });

  it("flags 'blurry' below BLUR_MIN_VARIANCE", () => {
    let blurred = sharp;
    // Heavy blur (a strong defocus), well past the 5 passes of the ratio test.
    for (let i = 0; i < 40; i++) blurred = boxBlur(blurred, size, size);
    const r = assessQuality({ ...base, gray: blurred });
    expect(r.metrics.variance).toBeLessThan(BLUR_MIN_VARIANCE);
    expect(r.reasons).toEqual(['blurry']);
  });
});
