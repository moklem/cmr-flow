import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  convertPhoto,
  deriveExpected,
  parsePhotoName,
  targetSize,
} from '../../scripts/prepare-phone-photos';

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'phone-photos-'));
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'pod-clean-100002.expected.json'), '{}');
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** 3000x4000 gradient with EXIF orientation 6 (rotate 90 degrees) and a copyright tag. */
async function gradientWithExif(): Promise<Buffer> {
  const w = 3000;
  const h = 4000;
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      raw[i] = (x * 255) / w;
      raw[i + 1] = (y * 255) / h;
      raw[i + 2] = 128;
    }
  }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } })
    .jpeg({ quality: 90 })
    .withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'invented test camera' } } })
    .toBuffer();
}

describe('parsePhotoName', () => {
  it('parses stem, device and variant', () => {
    expect(parsePhotoName('pod-clean-100002__iphone-sun.jpg', dir)).toEqual({
      sourceStem: 'pod-clean-100002',
      device: 'iphone',
      variant: 'sun',
    });
    expect(parsePhotoName('pod-clean-100002__android-indoor-angle.jpg', dir).variant).toBe('indoor-angle');
  });

  it('rejects names without the double underscore and names the file', () => {
    expect(() => parsePhotoName('IMG_1234.jpg', dir)).toThrow(/IMG_1234\.jpg/);
  });

  it('rejects an unknown device token', () => {
    expect(() => parsePhotoName('pod-clean-100002__pixel-sun.jpg', dir)).toThrow(/pod-clean-100002__pixel-sun\.jpg.*pixel/);
  });

  it('rejects an unknown source stem', () => {
    expect(() => parsePhotoName('pod-nonexistent__android-sun.jpg', dir)).toThrow(/pod-nonexistent__android-sun\.jpg/);
  });
});

describe('deriveExpected', () => {
  it('keeps the source ground truth and adds the photo origin', () => {
    const derived = deriveExpected(
      { referenceDate: '2026-11-02', documentType: 'cmr', handwritten: ['a'], wire: { x: 1 } },
      { sourceStem: 'pod-clean-100002', device: 'android', variant: 'blur' },
    );
    expect(derived).toEqual({
      referenceDate: '2026-11-02',
      documentType: 'cmr',
      handwritten: ['a'],
      wire: { x: 1 },
      origin: 'phone-photo',
      device: 'android',
      variant: 'blur',
      sourceStem: 'pod-clean-100002',
    });
  });
});

describe('deriveExpected screen marker', () => {
  it('marks a screen photo as a non-gate fixture and leaves print photos unmarked', () => {
    const src = { referenceDate: '2026-11-02', documentType: 'cmr', handwritten: [], wire: {} };
    const screen = deriveExpected(src, { sourceStem: 'pod-legacy-100003', device: 'android', variant: 'screen' });
    expect(screen).toMatchObject({ captureMedium: 'screen', safetyGate: false });
    const print = deriveExpected(src, { sourceStem: 'pod-legacy-100003', device: 'android', variant: 'sun' });
    expect(print).not.toHaveProperty('captureMedium');
  });
});

describe('targetSize', () => {
  it('caps the long side at 2400 and never enlarges', () => {
    expect(targetSize(3000, 4000)).toEqual({ width: 1800, height: 2400 });
    expect(targetSize(1240, 1754)).toEqual({ width: 1240, height: 1754 });
  });
});

describe('convertPhoto', () => {
  it('applies EXIF orientation, caps the size and leaves no EXIF', async () => {
    const input = await gradientWithExif();
    expect((await sharp(input).metadata()).exif).toBeDefined();

    const { data, width, height } = await convertPhoto(input, 'test.jpg');
    const meta = await sharp(data).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(meta.format).toBe('jpeg');
    // Orientation 6 turns the 3000x4000 portrait into a 4000x3000 landscape, capped to 2400 px.
    expect(width).toBe(2400);
    expect(height).toBe(1800);
    expect(meta.width).toBe(2400);
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(2400);
    expect(data.length).toBeLessThanOrEqual(1.5 * 1024 * 1024);
  });

  it('rejects HEIC input with the share hint', async () => {
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(32)]);
    await expect(convertPhoto(heic, 'IMG_0001.heic')).rejects.toThrow(/IMG_0001\.heic.*Most Compatible/s);
  });

  it('rejects non-JPEG bytes', async () => {
    await expect(convertPhoto(Buffer.from('not an image at all'), 'x.jpg')).rejects.toThrow(/x\.jpg.*not a JPEG/);
  });
});
