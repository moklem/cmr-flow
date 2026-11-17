// FR-B-06 / D-05: pins the CURRENT quality thresholds to the committed phone photos.
// Honest scope (user decision 2026-11-18): the calibration set is n=1, an Android photo of a monitor
// (screen photo). It is NOT a calibration of the thresholds; it only guards that the gate keeps
// giving the same decision on the data we have. See docs/DEVICES.md.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { measurePhoto } from '@/scripts/measure-quality';
import {
  BLUR_MIN_VARIANCE,
  BRIGHT_MIN_LUMA,
  DARK_MAX_LUMA,
  MIN_SHORT_SIDE,
} from '@/lib/client/quality-thresholds';

const dir = path.resolve('fixtures', 'phone-photos');
const photos = readdirSync(dir).filter((f) => f.endsWith('.jpg'));

describe('current thresholds are pinned (uncalibrated starting values)', () => {
  it('keeps the starting values', () => {
    expect({ BLUR_MIN_VARIANCE, DARK_MAX_LUMA, BRIGHT_MIN_LUMA, MIN_SHORT_SIDE }).toEqual({
      BLUR_MIN_VARIANCE: 60,
      DARK_MAX_LUMA: 60,
      BRIGHT_MIN_LUMA: 250,
      MIN_SHORT_SIDE: 1000,
    });
  });
});

describe('committed phone photos', () => {
  it('has a matching expected file with origin phone-photo for every photo', () => {
    expect(photos.length).toBeGreaterThanOrEqual(1);
    for (const file of photos) {
      const expected = JSON.parse(readFileSync(path.join(dir, file.replace(/\.jpg$/, '.expected.json')), 'utf8'));
      expect(expected.origin).toBe('phone-photo');
    }
  });

  it('pod-legacy-100003__android-screen.jpg: sharp and well lit, only the shared copy size is below the limit', async () => {
    const m = await measurePhoto(readFileSync(path.join(dir, 'pod-legacy-100003__android-screen.jpg')));
    // Measured 2026-11-18 on the Node/sharp sample: variance 2853.6, luma 154.8, 821x1091 (n=1, screen photo).
    expect(m.metrics.variance).toBeGreaterThan(2500);
    expect(m.metrics.variance).toBeLessThan(3200);
    expect(m.metrics.luminance).toBeGreaterThan(150);
    expect(m.metrics.luminance).toBeLessThan(160);
    expect(m.reasons).not.toContain('blurry');
    expect(m.reasons).not.toContain('dark');
    expect(m.reasons).not.toContain('bright');
    // The photo reached us as a shared, already downscaled copy (short side 821 px, no EXIF), so the
    // short-side rule rejects it. A camera original is far larger; the rule is not changed on this evidence.
    expect(m.metrics.shortSide).toBe(821);
    expect(m.reasons).toEqual(['small']);
  });

  it('the screen photo is marked so it is not used as a safety-gate fixture', () => {
    const expected = JSON.parse(
      readFileSync(path.join(dir, 'pod-legacy-100003__android-screen.expected.json'), 'utf8'),
    );
    expect(expected.variant).toBe('screen');
    expect(expected.captureMedium).toBe('screen');
    expect(expected.safetyGate).toBe(false);
  });
});

describe('skeleton controls keep their decision', () => {
  it('sharp skeleton passes and the blurred twin is blurry', async () => {
    const sharpOne = await measurePhoto(readFileSync(path.resolve('fixtures', 'cmr-images', 'skeleton-sample.jpg')));
    const blurred = await measurePhoto(readFileSync(path.resolve('fixtures', 'cmr-images', 'skeleton-blurred.jpg')));
    expect(sharpOne.ok).toBe(true);
    expect(blurred.reasons).toContain('blurry');
  });
});
