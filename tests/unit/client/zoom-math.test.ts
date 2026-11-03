import { describe, expect, it } from 'vitest';
import {
  ABSOLUTE_MAX_ZOOM,
  DEFAULT_MAX_ZOOM,
  RESET_VIEW,
  clampView,
  doubleTapZoom,
  fitScale,
  makeGeometry,
  maxZoomFor,
  midpoint,
  panBy,
  pinch,
  rotatedSize,
  toCentreRelative,
  toggleZoom,
  wheelZoomFactor,
  zoomAt,
  zoomBy,
  type Geometry,
  type Point,
  type View,
} from '@/lib/client/zoom-math';

// A4-ish portrait page, 1200 x 1700 px, in an 800 x 600 container: height limits, fit = 600 / 1700.
const container = { w: 800, h: 600 };
const natural = { w: 1200, h: 1700 };
const geo: Geometry = makeGeometry(container, natural, 0);

/** Content-space point under a centre-relative screen point, for a view. */
function contentPointUnder(view: View, p: Point, g: Geometry): Point {
  const scale = g.fit * view.zoom;
  return { x: (p.x - view.x) / scale, y: (p.y - view.y) / scale };
}

describe('rotatedSize / fitScale', () => {
  it('swaps width and height for odd quarter turns only', () => {
    expect(rotatedSize({ w: 10, h: 20 }, 0)).toEqual({ w: 10, h: 20 });
    expect(rotatedSize({ w: 10, h: 20 }, 90)).toEqual({ w: 20, h: 10 });
    expect(rotatedSize({ w: 10, h: 20 }, 180)).toEqual({ w: 10, h: 20 });
    expect(rotatedSize({ w: 10, h: 20 }, 270)).toEqual({ w: 20, h: 10 });
    expect(rotatedSize({ w: 10, h: 20 }, -90)).toEqual({ w: 20, h: 10 });
    expect(rotatedSize({ w: 10, h: 20 }, 450)).toEqual({ w: 20, h: 10 });
  });

  it('fits the whole content into the container and may upscale small images', () => {
    expect(fitScale(container, natural)).toBeCloseTo(600 / 1700, 10);
    expect(fitScale({ w: 800, h: 600 }, { w: 100, h: 50 })).toBe(8);
    expect(fitScale({ w: 800, h: 600 }, { w: 4000, h: 100 })).toBe(0.2);
  });

  it('returns 0 for unknown or empty sizes instead of NaN or Infinity', () => {
    expect(fitScale({ w: 0, h: 0 }, natural)).toBe(0);
    expect(fitScale(container, { w: 0, h: 0 })).toBe(0);
  });

  it('recomputes the fit when the view is rotated by 90 degrees', () => {
    const rotated = makeGeometry(container, natural, 90);
    expect(rotated.content).toEqual({ w: 1700, h: 1200 });
    expect(rotated.fit).toBeCloseTo(Math.min(800 / 1700, 600 / 1200), 10);
  });
});

describe('maxZoomFor', () => {
  it('is about 6x for normal images and larger for big images, capped at 16x', () => {
    expect(maxZoomFor(1)).toBe(DEFAULT_MAX_ZOOM);
    expect(maxZoomFor(0.375)).toBe(DEFAULT_MAX_ZOOM); // 2 / 0.375 = 5.33
    expect(maxZoomFor(0.175)).toBeCloseTo(2 / 0.175, 10);
    expect(maxZoomFor(0.01)).toBe(ABSOLUTE_MAX_ZOOM);
    expect(maxZoomFor(0)).toBe(DEFAULT_MAX_ZOOM);
  });
});

describe('clampView', () => {
  it('forces zoom into [1, max] and keeps the content centred at fit', () => {
    expect(clampView({ zoom: 0.2, x: 50, y: 50 }, geo)).toEqual(RESET_VIEW);
    expect(clampView({ zoom: 99, x: 0, y: 0 }, geo).zoom).toBe(geo.maxZoom);
  });

  it('centres an axis on which the content is smaller than the container', () => {
    // At fit the page is 423 px wide in an 800 px container: horizontal offset must be 0, vertical too (equal).
    const v = clampView({ zoom: 1, x: 120, y: -80 }, geo);
    expect(v.x).toBe(0);
    expect(v.y).toBe(0);
  });

  it('never leaves a gap at an edge once the content is larger than the container', () => {
    const zoom = 3;
    const w = geo.content.w * geo.fit * zoom; // 1270.6
    const h = geo.content.h * geo.fit * zoom; // 1800
    const v = clampView({ zoom, x: 9999, y: -9999 }, geo);
    expect(v.x).toBeCloseTo((w - 800) / 2, 6);
    expect(v.y).toBeCloseTo(-(h - 600) / 2, 6);
    // And the symmetrical limit on the other side.
    const w2 = clampView({ zoom, x: -9999, y: 9999 }, geo);
    expect(w2.x).toBeCloseTo(-(w - 800) / 2, 6);
    expect(w2.y).toBeCloseTo((h - 600) / 2, 6);
  });

  it('keeps part of the image visible whatever the offset (cannot be dragged out of view)', () => {
    for (const zoom of [1, 1.5, 2, 4, 6]) {
      for (const off of [-1e6, -500, 0, 500, 1e6]) {
        const v = clampView({ zoom, x: off, y: off }, geo);
        const d = { w: geo.content.w * geo.fit * v.zoom, h: geo.content.h * geo.fit * v.zoom };
        // Visible overlap of the content with the container is always positive on both axes.
        const overlapX = Math.min(400, v.x + d.w / 2) - Math.max(-400, v.x - d.w / 2);
        const overlapY = Math.min(300, v.y + d.h / 2) - Math.max(-300, v.y - d.h / 2);
        expect(overlapX).toBeGreaterThan(0);
        expect(overlapY).toBeGreaterThan(0);
      }
    }
  });

  it('survives an unknown geometry (fit 0)', () => {
    const unknown = makeGeometry({ w: 0, h: 0 }, natural, 0);
    expect(clampView({ zoom: 3, x: 10, y: 10 }, unknown)).toEqual({ zoom: 3, x: 0, y: 0 });
  });
});

describe('zoomAt', () => {
  it('keeps the content point under the cursor fixed (wheel zoom towards the pointer)', () => {
    const focal = { x: 120, y: -60 };
    const start = zoomAt(RESET_VIEW, 2, { x: 0, y: 0 }, geo);
    const before = contentPointUnder(start, focal, geo);
    const next = zoomAt(start, 3.2, focal, geo);
    const after = contentPointUnder(next, focal, geo);
    expect(next.zoom).toBeCloseTo(3.2, 10);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it('is the identity for the point under the cursor over a chain of zooms (content fills the container)', () => {
    // 3:2 image in a 3:2 container: it fills the container at fit, so clamping never moves the anchor.
    const filled = makeGeometry(container, { w: 1200, h: 900 }, 0);
    const focal = { x: 30, y: 20 };
    let v: View = RESET_VIEW;
    const anchor = contentPointUnder(v, focal, filled);
    for (const z of [1.2, 1.8, 2.5, 3.1]) {
      v = zoomAt(v, z, focal, filled);
      const now = contentPointUnder(v, focal, filled);
      expect(now.x).toBeCloseTo(anchor.x, 5);
      expect(now.y).toBeCloseTo(anchor.y, 5);
    }
  });

  it('zooming at the centre of a fitted image only scales it', () => {
    expect(zoomAt(RESET_VIEW, 2, { x: 0, y: 0 }, geo)).toEqual({ zoom: 2, x: 0, y: 0 });
  });

  it('clamps at the maximum and cannot go below fit', () => {
    expect(zoomAt(RESET_VIEW, 100, { x: 50, y: 50 }, geo).zoom).toBe(geo.maxZoom);
    expect(zoomAt({ zoom: 2, x: 0, y: 0 }, 0.1, { x: 50, y: 50 }, geo)).toEqual(RESET_VIEW);
  });

  it('zooming out towards a corner never reveals empty space (offset is re-clamped)', () => {
    const zoomed = zoomAt(RESET_VIEW, 4, { x: 350, y: 250 }, geo);
    const out = zoomAt(zoomed, 1.5, { x: -350, y: -250 }, geo);
    expect(out).toEqual(clampView(out, geo));
  });

  it('zoomBy with the button step zooms around the centre', () => {
    const v = zoomBy(RESET_VIEW, 1.5, geo);
    expect(v).toEqual({ zoom: 1.5, x: 0, y: 0 });
    expect(zoomBy(v, 1 / 1.5, geo)).toEqual({ zoom: 1, x: 0, y: 0 });
  });
});

describe('panBy', () => {
  it('moves a zoomed image and clamps at the edges', () => {
    const z: View = { zoom: 3, x: 0, y: 0 };
    expect(panBy(z, 40, -25, geo)).toEqual({ zoom: 3, x: 40, y: -25 });
    const hitEdge = panBy(z, 10_000, 0, geo);
    expect(hitEdge.x).toBeCloseTo((geo.content.w * geo.fit * 3 - 800) / 2, 6);
  });

  it('does nothing at fit (nothing to pan)', () => {
    expect(panBy(RESET_VIEW, 50, 50, geo)).toEqual(RESET_VIEW);
  });
});

describe('pinch', () => {
  const a0: Point = { x: -50, y: 0 };
  const b0: Point = { x: 50, y: 0 };

  it('scales by the ratio of the finger distances', () => {
    const next = pinch(RESET_VIEW, [a0, b0], [{ x: -100, y: 0 }, { x: 100, y: 0 }], geo);
    expect(next.zoom).toBeCloseTo(2, 10);
  });

  it('zooms towards the pinch centre: the content point under the midpoint stays under it', () => {
    const start: View = zoomAt(RESET_VIEW, 2, { x: 0, y: 0 }, geo);
    const prev: [Point, Point] = [{ x: 100, y: 50 }, { x: 200, y: 50 }];
    const cur: [Point, Point] = [{ x: 75, y: 50 }, { x: 225, y: 50 }]; // same midpoint (150, 50), 1.5x apart
    const before = contentPointUnder(start, midpoint(...prev), geo);
    const next = pinch(start, prev, cur, geo);
    const after = contentPointUnder(next, midpoint(...cur), geo);
    expect(next.zoom).toBeCloseTo(3, 10);
    expect(after.x).toBeCloseTo(before.x, 5);
    expect(after.y).toBeCloseTo(before.y, 5);
  });

  it('pans when both fingers move together without changing the distance', () => {
    const start: View = { zoom: 3, x: 0, y: 0 };
    const next = pinch(start, [a0, b0], [{ x: -30, y: 20 }, { x: 70, y: 20 }], geo);
    expect(next.zoom).toBeCloseTo(3, 10);
    expect(next.x).toBeCloseTo(20, 6);
    expect(next.y).toBeCloseTo(20, 6);
  });

  it('respects min and max zoom', () => {
    expect(pinch(RESET_VIEW, [a0, b0], [{ x: -5, y: 0 }, { x: 5, y: 0 }], geo)).toEqual(RESET_VIEW);
    expect(pinch(RESET_VIEW, [a0, b0], [{ x: -5000, y: 0 }, { x: 5000, y: 0 }], geo).zoom).toBe(geo.maxZoom);
  });

  it('ignores a degenerate start (both fingers on the same spot)', () => {
    const same: Point = { x: 10, y: 10 };
    expect(pinch({ zoom: 2, x: 0, y: 0 }, [same, same], [a0, b0], geo).zoom).toBe(2);
  });
});

describe('double tap / double click', () => {
  it('zooms in towards the tapped point from fit, then goes back to fit', () => {
    const focal = { x: 100, y: -80 };
    const zoomed = toggleZoom(RESET_VIEW, focal, geo);
    expect(zoomed.zoom).toBeCloseTo(doubleTapZoom(geo), 10);
    expect(zoomed.zoom).toBeGreaterThan(1);
    const before = contentPointUnder(RESET_VIEW, focal, geo);
    const after = contentPointUnder(zoomed, focal, geo);
    expect(after.x).toBeCloseTo(before.x, 5);
    expect(after.y).toBeCloseTo(before.y, 5);
    expect(toggleZoom(zoomed, focal, geo)).toEqual(RESET_VIEW);
  });

  it('uses 1:1 pixels when that is a sensible 2x to 4x, otherwise clamps into that range', () => {
    expect(doubleTapZoom({ ...geo, fit: 0.4, maxZoom: 6 })).toBeCloseTo(2.5, 10);
    expect(doubleTapZoom({ ...geo, fit: 0.9, maxZoom: 6 })).toBe(2);
    expect(doubleTapZoom({ ...geo, fit: 0.1, maxZoom: 16 })).toBe(4);
  });
});

describe('wheelZoomFactor', () => {
  it('zooms in for negative deltaY and out for positive, symmetrically', () => {
    const up = wheelZoomFactor(-100, 0, false);
    const down = wheelZoomFactor(100, 0, false);
    expect(up).toBeGreaterThan(1);
    expect(down).toBeLessThan(1);
    expect(up * down).toBeCloseTo(1, 10);
  });

  it('gives trackpad pinch (ctrlKey) more gain per pixel and converts line mode', () => {
    expect(wheelZoomFactor(-5, 0, true)).toBeGreaterThan(wheelZoomFactor(-5, 0, false));
    expect(wheelZoomFactor(-3, 1, false)).toBeCloseTo(wheelZoomFactor(-48, 0, false), 10);
  });

  it('caps a single huge event so one flick cannot jump to the maximum', () => {
    expect(wheelZoomFactor(-100_000, 0, false)).toBe(wheelZoomFactor(-240, 0, false));
  });
});

describe('toCentreRelative', () => {
  it('subtracts the container centre', () => {
    expect(toCentreRelative(150, 90, { left: 50, top: 40, width: 200, height: 100 })).toEqual({ x: 0, y: 0 });
    expect(toCentreRelative(50, 40, { left: 50, top: 40, width: 200, height: 100 })).toEqual({ x: -100, y: -50 });
  });
});
