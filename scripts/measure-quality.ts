/**
 * Prints blur variance, mean luma, short side and the gate decision for every committed phone photo
 * and the skeleton controls, using the pure functions of lib/client/quality.ts on a grayscale sample
 * of QUALITY_SAMPLE_LONG_SIDE pixels made with sharp (FR-B-06, D-05).
 *
 * The phone measures on a canvas, this script on a Node/sharp sample, so the numbers are close but not
 * identical; plan 03-12 compares them with the QUALITY_OVERRIDE values logged on real phones.
 *
 *   pnpm tsx scripts/measure-quality.ts
 */
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { assessQuality, type QualityResult } from '../lib/client/quality';
import {
  BLUR_MIN_VARIANCE,
  BRIGHT_MIN_LUMA,
  DARK_MAX_LUMA,
  MIN_SHORT_SIDE,
  QUALITY_SAMPLE_LONG_SIDE,
} from '../lib/client/quality-thresholds';

export type PhotoMeasurement = QualityResult & { width: number; height: number };

/** Orientation-corrected size plus a grayscale sample, then the pure quality assessment. */
export async function measurePhoto(buffer: Buffer): Promise<PhotoMeasurement> {
  const oriented = await sharp(buffer).rotate().toBuffer({ resolveWithObject: true });
  const width = oriented.info.width;
  const height = oriented.info.height;
  const scale = Math.min(1, QUALITY_SAMPLE_LONG_SIDE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const raw = await sharp(oriented.data).resize(w, h, { fit: 'fill' }).greyscale().raw().toBuffer();
  const gray = new Uint8ClampedArray(raw.buffer, raw.byteOffset, w * h);
  const result = assessQuality({ gray, w, h, originalWidth: width, originalHeight: height });
  return { ...result, width, height };
}

async function listJpegs(dir: string, only?: (name: string) => boolean): Promise<string[]> {
  if (!existsSync(dir)) return [];
  return (await readdir(dir))
    .filter((f) => /\.jpe?g$/i.test(f) && (only ? only(f) : true))
    .sort()
    .map((f) => path.join(dir, f));
}

async function main(): Promise<void> {
  const files = [
    ...(await listJpegs(path.resolve('fixtures', 'phone-photos'))),
    ...(await listJpegs(path.resolve('fixtures', 'cmr-images'), (n) => n.startsWith('skeleton-'))),
  ];
  console.log(
    `thresholds: blur variance >= ${BLUR_MIN_VARIANCE}, luma ${DARK_MAX_LUMA}..${BRIGHT_MIN_LUMA}, short side >= ${MIN_SHORT_SIDE}, sample ${QUALITY_SAMPLE_LONG_SIDE}px`,
  );
  console.log('file | size | variance | luma | short side | decision');
  for (const file of files) {
    const m = await measurePhoto(await readFile(file));
    const decision = m.ok ? 'pass' : `reject (${m.reasons.join(', ')})`;
    console.log(
      `${path.basename(file)} | ${m.width}x${m.height} | ${m.metrics.variance.toFixed(1)} | ${m.metrics.luminance.toFixed(1)} | ${m.metrics.shortSide} | ${decision}`,
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
