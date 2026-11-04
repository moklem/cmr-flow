import { describe, expect, it } from 'vitest';
import { FIXED_FOCUS, LOUPE_ZOOM, containRect, fixedLoupe, loupeView } from '@/lib/client/loupe-math';

describe('containRect', () => {
  it('fits a tall image into a wide box, centred and never cropped', () => {
    expect(containRect(400, 300, 800, 1200)).toEqual({ x: 100, y: 0, w: 200, h: 300 });
  });
  it('letterboxes a wide image top and bottom', () => {
    expect(containRect(400, 400, 800, 400)).toEqual({ x: 0, y: 100, w: 400, h: 200 });
  });
  it('returns an empty rect for a zero-sized input', () => {
    expect(containRect(400, 300, 0, 0)).toEqual({ x: 0, y: 0, w: 0, h: 0 });
  });
});

describe('loupeView', () => {
  const rect = { x: 100, y: 0, w: 200, h: 300 };
  const base = { rect, zoom: LOUPE_ZOOM, loupeW: 120, loupeH: 90 };

  it('uses 3x as the default zoom', () => {
    expect(LOUPE_ZOOM).toBe(3);
  });
  it('sizes the background at rect * zoom', () => {
    const v = loupeView({ ...base, focus: { fx: 0.5, fy: 0.5 } });
    expect(v.backgroundWidth).toBe(600);
    expect(v.backgroundHeight).toBe(900);
  });
  it('centres the focus in the middle', () => {
    const v = loupeView({ ...base, focus: { fx: 0.5, fy: 0.5 } });
    expect(v.offsetX).toBe(300 - 60);
    expect(v.offsetY).toBe(450 - 45);
  });
  it('clamps at the top left to a zero offset', () => {
    const v = loupeView({ ...base, focus: { fx: 0, fy: 0 } });
    expect(v.offsetX).toBe(0);
    expect(v.offsetY).toBe(0);
  });
  it('clamps at the bottom right so it never shows outside the image', () => {
    const v = loupeView({ ...base, focus: { fx: 1, fy: 1 } });
    expect(v.offsetX).toBe(600 - 120);
    expect(v.offsetY).toBe(900 - 90);
  });
  it('returns the effective (clamped) focus', () => {
    const v = loupeView({ ...base, focus: { fx: 0, fy: 1 } });
    expect(v.focus.fx).toBeCloseTo(60 / 600);
    expect(v.focus.fy).toBeCloseTo((900 - 45) / 900);
  });
  it('centres on an axis where the magnified image is smaller than the loupe', () => {
    const v = loupeView({
      rect: { x: 0, y: 0, w: 20, h: 300 },
      focus: { fx: 0.5, fy: 0.5 },
      zoom: 3,
      loupeW: 120,
      loupeH: 90,
    });
    // background width 60 < loupe 120: the offset is negative, which centres the image.
    expect(v.offsetX).toBe((60 - 120) / 2);
  });
});

describe('fixedLoupe', () => {
  it('returns null for an empty rect', () => {
    expect(fixedLoupe({ x: 0, y: 0, w: 0, h: 0 })).toBeNull();
    expect(fixedLoupe({ x: 0, y: 0, w: 100, h: 0 })).toBeNull();
  });
  it('sizes a 4:3 loupe at 42 % of the width, limited by 60 % of the height', () => {
    const wide = fixedLoupe({ x: 0, y: 0, w: 200, h: 300 });
    expect(wide?.loupeW).toBe(84);
    expect(wide?.loupeH).toBe(63);
    // Short photo area: the height limit wins (h * 0.6 / 3 * 4 = 80).
    const short = fixedLoupe({ x: 0, y: 0, w: 400, h: 100 });
    expect(short?.loupeW).toBe(80);
    expect(short?.loupeH).toBe(60);
  });
  it('always shows the photo centre at 3x', () => {
    const rect = { x: 10, y: 5, w: 200, h: 300 };
    const l = fixedLoupe(rect)!;
    expect(FIXED_FOCUS).toEqual({ fx: 0.5, fy: 0.5 });
    expect(l.view.backgroundWidth).toBe(600);
    expect(l.view.backgroundHeight).toBe(900);
    expect(l.view.offsetX).toBe((600 - l.loupeW) / 2);
    expect(l.view.offsetY).toBe((900 - l.loupeH) / 2);
    expect(l.view.focus.fx).toBeCloseTo(0.5);
    expect(l.view.focus.fy).toBeCloseTo(0.5);
  });
  it('depends on the rect only: the same rect gives the same view', () => {
    const rect = { x: 0, y: 0, w: 240, h: 180 };
    expect(fixedLoupe(rect)).toEqual(fixedLoupe({ ...rect }));
  });
});
