/**
 * Pure transform math for the pan/zoom image viewer (components/ui/PanZoomImage.tsx).
 *
 * Model: the content (the page image, possibly rotated by a multiple of 90 degrees) is drawn with its
 * centre at the container centre plus an offset (x, y), scaled by `fit * zoom`. `fit` is the scale at
 * which the whole content just fits the container, so zoom 1 = "fit" and is also the minimum.
 * All points handed to these functions are relative to the CONTAINER CENTRE, in CSS pixels, so that
 * the DOM layer only has to subtract the element centre from a pointer position.
 */

export type Size = { w: number; h: number };
export type Point = { x: number; y: number };
/** zoom is relative to fit; x/y is the offset of the content centre from the container centre in px. */
export type View = { zoom: number; x: number; y: number };
export type Geometry = {
  container: Size;
  /** Natural size of the content AFTER rotation (see rotatedSize). */
  content: Size;
  /** Scale that makes the whole content fit the container (0 when the geometry is not known yet). */
  fit: number;
  /** Largest allowed zoom, relative to fit. */
  maxZoom: number;
};

export const MIN_ZOOM = 1;
export const DEFAULT_MAX_ZOOM = 6;
export const ABSOLUTE_MAX_ZOOM = 16;
export const BUTTON_STEP = 1.5;
export const RESET_VIEW: View = { zoom: MIN_ZOOM, x: 0, y: 0 };

const EPS = 1e-6;

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Natural size after rotating by a multiple of 90 degrees (odd multiples swap width and height). */
export function rotatedSize(size: Size, rotation: number): Size {
  const quarter = ((Math.round(rotation / 90) % 4) + 4) % 4;
  return quarter % 2 === 1 ? { w: size.h, h: size.w } : { w: size.w, h: size.h };
}

/** Scale at which the whole content fits the container. 0 if either size is unknown or empty. */
export function fitScale(container: Size, content: Size): number {
  if (!(container.w > 0 && container.h > 0 && content.w > 0 && content.h > 0)) return 0;
  return Math.min(container.w / content.w, container.h / content.h);
}

/**
 * Max zoom relative to fit: about 6x, but large images may go further so that at least 2 image pixels
 * can be spread over one screen pixel row (2 / fit), capped at 16x.
 */
export function maxZoomFor(fit: number): number {
  if (!(fit > 0)) return DEFAULT_MAX_ZOOM;
  return clamp(2 / fit, DEFAULT_MAX_ZOOM, ABSOLUTE_MAX_ZOOM);
}

export function makeGeometry(container: Size, naturalSize: Size, rotation: number): Geometry {
  const content = rotatedSize(naturalSize, rotation);
  const fit = fitScale(container, content);
  return { container, content, fit, maxZoom: maxZoomFor(fit) };
}

/** Size of the content on screen at the given zoom. */
export function displayedSize(geo: Geometry, zoom: number): Size {
  return { w: geo.content.w * geo.fit * zoom, h: geo.content.h * geo.fit * zoom };
}

/**
 * Keeps the zoom inside [1, maxZoom] and the content inside the container: on an axis where the content
 * is larger than the container it may not leave a gap at either edge, on an axis where it is smaller
 * (or equal) it stays centred. So the image can never be dragged out of view.
 */
export function clampView(view: View, geo: Geometry): View {
  const zoom = clamp(view.zoom, MIN_ZOOM, Math.max(MIN_ZOOM, geo.maxZoom));
  if (!(geo.fit > 0)) return { zoom, x: 0, y: 0 };
  const d = displayedSize(geo, zoom);
  const maxX = Math.max(0, (d.w - geo.container.w) / 2);
  const maxY = Math.max(0, (d.h - geo.container.h) / 2);
  // `+ 0` turns -0 into 0.
  return { zoom, x: clamp(view.x, -maxX, maxX) + 0, y: clamp(view.y, -maxY, maxY) + 0 };
}

/**
 * Zooms to `nextZoom` keeping the content point under `focal` exactly where it is.
 * (Content point under the focal point: (focal - offset) / oldScale; after zooming it must satisfy
 * focal = offset' + point * newScale, hence offset' = focal - (focal - offset) * ratio.)
 */
export function zoomAt(view: View, nextZoom: number, focal: Point, geo: Geometry): View {
  const from = clampView(view, geo);
  const zoom = clamp(nextZoom, MIN_ZOOM, Math.max(MIN_ZOOM, geo.maxZoom));
  const ratio = zoom / from.zoom;
  return clampView(
    { zoom, x: focal.x - (focal.x - from.x) * ratio, y: focal.y - (focal.y - from.y) * ratio },
    geo,
  );
}

/** Multiplies the zoom by `factor` around `focal` (default: the container centre, for the +/- buttons). */
export function zoomBy(view: View, factor: number, geo: Geometry, focal: Point = { x: 0, y: 0 }): View {
  return zoomAt(view, view.zoom * factor, focal, geo);
}

/** Drag: moves the content by (dx, dy), clamped. */
export function panBy(view: View, dx: number, dy: number, geo: Geometry): View {
  const from = clampView(view, geo);
  return clampView({ zoom: from.zoom, x: from.x + dx, y: from.y + dy }, geo);
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Two-finger gesture between two frames. The zoom changes by the ratio of the finger distances, and the
 * content point that was under the previous midpoint ends up under the new midpoint, so pinching zooms
 * towards the pinch centre and moving both fingers also pans.
 */
export function pinch(
  view: View,
  prev: readonly [Point, Point],
  cur: readonly [Point, Point],
  geo: Geometry,
): View {
  const from = clampView(view, geo);
  const prevDist = distance(prev[0], prev[1]);
  const curDist = distance(cur[0], cur[1]);
  const rawRatio = prevDist > EPS ? curDist / prevDist : 1;
  const zoom = clamp(from.zoom * rawRatio, MIN_ZOOM, Math.max(MIN_ZOOM, geo.maxZoom));
  const ratio = zoom / from.zoom;
  const p = midpoint(prev[0], prev[1]);
  const c = midpoint(cur[0], cur[1]);
  return clampView({ zoom, x: c.x - (p.x - from.x) * ratio, y: c.y - (p.y - from.y) * ratio }, geo);
}

/** Zoom used by double click / double tap: 1:1 image pixels if that is between 2x and 4x, else 2x..4x. */
export function doubleTapZoom(geo: Geometry): number {
  const oneToOne = geo.fit > 0 ? 1 / geo.fit : 2.5;
  return clamp(oneToOne, 2, Math.min(4, Math.max(MIN_ZOOM, geo.maxZoom)));
}

/** Double click / double tap: back to fit when zoomed in, otherwise zoom in towards the pointer. */
export function toggleZoom(view: View, focal: Point, geo: Geometry): View {
  const from = clampView(view, geo);
  if (from.zoom > MIN_ZOOM + 0.01) return RESET_VIEW;
  return zoomAt(from, doubleTapZoom(geo), focal, geo);
}

/**
 * Wheel event to zoom factor. Trackpad pinch arrives as wheel with ctrlKey and small deltas, so it gets
 * a larger gain. deltaMode 1 (lines) and 2 (pages) are converted to pixels first.
 */
export function wheelZoomFactor(deltaY: number, deltaMode: number, ctrlKey: boolean): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  const capped = clamp(px, -240, 240);
  const gain = ctrlKey ? 0.01 : 0.0018;
  return Math.exp(-capped * gain);
}

/** Pointer position (client coordinates) to a point relative to the container centre. */
export function toCentreRelative(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }): Point {
  return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 };
}

/** True once the view is zoomed in enough to need panning (used for cursors and touch-action). */
export function isZoomed(view: View): boolean {
  return view.zoom > MIN_ZOOM + 0.001;
}
