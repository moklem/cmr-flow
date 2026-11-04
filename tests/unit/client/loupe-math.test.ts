import { describe, expect, it } from 'vitest';
import { LOUPE_ZOOM, containRect, loupeView, nudgeFocus, pointToFocus } from '@/lib/client/loupe-math';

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

describe('pointToFocus', () => {
  const rect = { x: 100, y: 0, w: 200, h: 300 };
  it('maps a point inside the rect to 0..1', () => {
    expect(pointToFocus(200, 150, rect)).toEqual({ fx: 0.5, fy: 0.5 });
    expect(pointToFocus(100, 0, rect)).toEqual({ fx: 0, fy: 0 });
  });
  it('clamps points outside the rect to the edge', () => {
    expect(pointToFocus(-50, 999, rect)).toEqual({ fx: 0, fy: 1 });
    expect(pointToFocus(999, -5, rect)).toEqual({ fx: 1, fy: 0 });
  });
  it('returns the centre for an empty rect', () => {
    expect(pointToFocus(10, 10, { x: 0, y: 0, w: 0, h: 0 })).toEqual({ fx: 0.5, fy: 0.5 });
  });
});

describe('nudgeFocus', () => {
  it('moves by the step for each arrow key', () => {
    const f = { fx: 0.5, fy: 0.5 };
    expect(nudgeFocus(f, 'ArrowLeft', 0.05).fx).toBeCloseTo(0.45);
    expect(nudgeFocus(f, 'ArrowRight', 0.05).fx).toBeCloseTo(0.55);
    expect(nudgeFocus(f, 'ArrowUp', 0.05).fy).toBeCloseTo(0.45);
    expect(nudgeFocus(f, 'ArrowDown', 0.05).fy).toBeCloseTo(0.55);
  });
  it('never leaves 0..1', () => {
    expect(nudgeFocus({ fx: 0.02, fy: 0.98 }, 'ArrowLeft', 0.05).fx).toBe(0);
    expect(nudgeFocus({ fx: 0.02, fy: 0.98 }, 'ArrowDown', 0.05).fy).toBe(1);
    expect(nudgeFocus({ fx: 0.99, fy: 0.01 }, 'ArrowRight', 0.05).fx).toBe(1);
    expect(nudgeFocus({ fx: 0.99, fy: 0.01 }, 'ArrowUp', 0.05).fy).toBe(0);
  });
  it('returns the input for other keys', () => {
    const f = { fx: 0.3, fy: 0.7 };
    expect(nudgeFocus(f, 'Enter', 0.05)).toBe(f);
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
    expect(v.marker.x).toBe(rect.x);
    expect(v.marker.y).toBe(rect.y);
  });
  it('clamps at the bottom right so it never shows outside the image', () => {
    const v = loupeView({ ...base, focus: { fx: 1, fy: 1 } });
    expect(v.offsetX).toBe(600 - 120);
    expect(v.offsetY).toBe(900 - 90);
    expect(v.marker.x + v.marker.w).toBeCloseTo(rect.x + rect.w);
    expect(v.marker.y + v.marker.h).toBeCloseTo(rect.y + rect.h);
  });
  it('returns the marker as loupe/zoom in display px, inside the rect', () => {
    const v = loupeView({ ...base, focus: { fx: 0.5, fy: 0.5 } });
    expect(v.marker.w).toBe(40);
    expect(v.marker.h).toBe(30);
    expect(v.marker.x).toBeGreaterThanOrEqual(rect.x);
    expect(v.marker.y).toBeGreaterThanOrEqual(rect.y);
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
    expect(v.marker.w).toBe(20);
    expect(v.marker.x).toBe(0);
  });
});
