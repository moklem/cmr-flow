/**
 * Turns raw phone JPEGs of PRINTED, INVENTED CMRs into committed fixtures (D-05, T-03-04, T-03-07).
 *
 *   phone-photos-incoming/<sourceStem>__<device>-<variant>.jpg      (untracked, originals with EXIF)
 *   -> fixtures/phone-photos/<same name>.jpg                        (long side <= 2400 px, no metadata)
 *   -> fixtures/phone-photos/<same name>.expected.json              (derived from the printed source)
 *
 * Naming rule: `<sourceStem>__<device>-<variant>.jpg`, device `android` or `iphone`, for example
 * `pod-clean-100002__iphone-sun.jpg`. The sourceStem must exist in fixtures/cmr-images.
 *
 * Metadata: sharp drops EXIF, GPS and ICC unless metadata output is requested explicitly. This
 * script never requests it, and the unit test asserts the output has no EXIF.
 *
 *   pnpm tsx scripts/prepare-phone-photos.ts [--force]
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

export const MAX_LONG_SIDE = 2400;
export const JPEG_QUALITY = 85;
export const MAX_OUTPUT_BYTES = 1.5 * 1024 * 1024;
export const DEVICES = ['android', 'iphone'] as const;
export type Device = (typeof DEVICES)[number];

const HEIC_HINT =
  "share the photo as JPEG (iPhone: Settings > Camera > Formats > Most Compatible, or share with 'Options > Most Compatible')";

export type PhotoMeta = { sourceStem: string; device: Device; variant: string };

const defaultSourceDir = () => path.resolve('fixtures', 'cmr-images');

/** Parses `<sourceStem>__<device>-<variant>.jpg`; throws a message naming the file when invalid. */
export function parsePhotoName(fileName: string, sourceDir: string = defaultSourceDir()): PhotoMeta {
  const base = path.basename(fileName);
  const match = /^(.+?)__([a-z]+)-([A-Za-z0-9-]+)\.jpe?g$/i.exec(base);
  if (!match) {
    throw new Error(
      `${base}: name must be <sourceStem>__<device>-<variant>.jpg, for example pod-clean-100002__iphone-sun.jpg`,
    );
  }
  const sourceStem = match[1] as string;
  const device = (match[2] as string).toLowerCase();
  const variant = match[3] as string;
  if (!(DEVICES as readonly string[]).includes(device)) {
    throw new Error(`${base}: unknown device "${device}", use one of ${DEVICES.join(', ')}`);
  }
  if (!existsSync(path.join(sourceDir, `${sourceStem}.expected.json`))) {
    throw new Error(`${base}: no fixtures/cmr-images/${sourceStem}.expected.json for source stem "${sourceStem}"`);
  }
  return { sourceStem, device: device as Device, variant };
}

type SourceExpected = {
  referenceDate: unknown;
  documentType: unknown;
  handwritten: unknown;
  wire: unknown;
  [key: string]: unknown;
};

/** Keeps the ground truth of the printed source and records where the photo came from. */
export function deriveExpected(sourceExpected: SourceExpected, meta: PhotoMeta) {
  // A variant starting with `screen` is a photo of a monitor, not of printed paper (user decision
  // 2026-11-18): it is marked so downstream plans never treat it as a safety-gate fixture.
  const isScreen = /^screen/i.test(meta.variant);
  return {
    referenceDate: sourceExpected.referenceDate,
    documentType: sourceExpected.documentType,
    handwritten: sourceExpected.handwritten,
    wire: sourceExpected.wire,
    origin: 'phone-photo' as const,
    device: meta.device,
    variant: meta.variant,
    sourceStem: meta.sourceStem,
    ...(isScreen ? { captureMedium: 'screen' as const, safetyGate: false } : {}),
  };
}

/** Target size: long side capped at 2400 px, never enlarged. */
export function targetSize(w: number, h: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_LONG_SIDE / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

function isHeic(buf: Buffer): boolean {
  // ISO base media file: bytes 4..8 are "ftyp", the brand follows.
  if (buf.length < 12 || buf.toString('ascii', 4, 8) !== 'ftyp') return false;
  return /^(heic|heix|hevc|hevx|mif1|msf1|heim|heis)/.test(buf.toString('ascii', 8, 12));
}

/** Rotate by EXIF, resize, re-encode without metadata. Throws on HEIC, non-JPEG and oversized output. */
export async function convertPhoto(input: Buffer, label: string): Promise<{ data: Buffer; width: number; height: number }> {
  if (isHeic(input)) throw new Error(`${label}: HEIC input is not supported, ${HEIC_HINT}`);
  const isJpeg = input.length > 3 && input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff;
  if (!isJpeg) throw new Error(`${label}: not a JPEG file, ${HEIC_HINT}`);

  const rotated = await sharp(input).rotate().toBuffer({ resolveWithObject: true });
  const { width, height } = targetSize(rotated.info.width, rotated.info.height);
  // No withMetadata call: EXIF, GPS and ICC are dropped.
  const data = await sharp(rotated.data)
    .resize({ width, height, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer();
  if (data.length > MAX_OUTPUT_BYTES) {
    throw new Error(`${label}: output is ${Math.round(data.length / 1024)} KB, above the 1.5 MB limit`);
  }
  const meta = await sharp(data).metadata();
  return { data, width: meta.width ?? width, height: meta.height ?? height };
}

async function main(): Promise<void> {
  const force = process.argv.includes('--force');
  const incoming = path.resolve('phone-photos-incoming');
  const out = path.resolve('fixtures', 'phone-photos');
  if (!existsSync(incoming)) {
    throw new Error('phone-photos-incoming/ does not exist: create it at the repo root and copy the JPEGs there');
  }
  const files = (await readdir(incoming)).filter((f) => /\.(jpe?g|heic|heif)$/i.test(f)).sort();
  if (files.length === 0) throw new Error('phone-photos-incoming/ holds no photos');
  await mkdir(out, { recursive: true });

  const errors: string[] = [];
  for (const file of files) {
    try {
      if (/\.(heic|heif)$/i.test(file)) throw new Error(`${file}: HEIC input is not supported, ${HEIC_HINT}`);
      const meta = parsePhotoName(file);
      const outName = file.replace(/\.jpeg$/i, '.jpg');
      const outJpg = path.join(out, outName);
      const outJson = outJpg.replace(/\.jpg$/i, '.expected.json');
      if (existsSync(outJpg) && !force) {
        console.log(`skip ${outName} (exists, use --force)`);
        continue;
      }
      const source = JSON.parse(
        await readFile(path.join(defaultSourceDir(), `${meta.sourceStem}.expected.json`), 'utf8'),
      ) as SourceExpected;
      const { data, width, height } = await convertPhoto(await readFile(path.join(incoming, file)), file);
      await writeFile(outJpg, data);
      await writeFile(outJson, JSON.stringify(deriveExpected(source, meta), null, 2) + '\n');
      console.log(`${outName}  ${width}x${height}  ${Math.round(data.length / 1024)} KB`);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (errors.length > 0) {
    for (const e of errors) console.error(`ERROR ${e}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
