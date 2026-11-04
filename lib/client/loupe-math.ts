/**
 * Pure geometry for the rectangular loupe on the photo preview (SPEC 24.5). DOM-free so it can be
 * unit-tested. The previewed image is the already preprocessed, EXIF-correct JPEG, so its natural
 * size is the displayed orientation. Focus is normalised 0..1 in image space; everything else is
 * CSS px.
 */

export const LOUPE_ZOOM = 3;

export type Rect = { x: number; y: number; w: number; h: number };
export type Focus = { fx: number; fy: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Where an object-contain image is drawn inside its box: centred, scaled to fit, never cropped. */
export function containRect(boxW: number, boxH: number, natW: number, natH: number): Rect {
  if (!(natW > 0) || !(natH > 0) || !(boxW > 0) || !(boxH > 0)) return { x: 0, y: 0, w: 0, h: 0 };
  const scale = Math.min(boxW / natW, boxH / natH);
  const w = natW * scale;
  const h = natH * scale;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}

/** Pointer position (container coordinates) to a focus point; points outside the image clamp to its edge. */
export function pointToFocus(px: number, py: number, rect: Rect): Focus {
  if (!(rect.w > 0) || !(rect.h > 0)) return { fx: 0.5, fy: 0.5 };
  return {
    fx: clamp((px - rect.x) / rect.w, 0, 1),
    fy: clamp((py - rect.y) / rect.h, 0, 1),
  };
}

/** Arrow keys move the focus by `step` (fraction of the image); other keys leave it unchanged. */
export function nudgeFocus(focus: Focus, key: string, step: number): Focus {
  switch (key) {
    case 'ArrowLeft':
      return { fx: clamp(focus.fx - step, 0, 1), fy: focus.fy };
    case 'ArrowRight':
      return { fx: clamp(focus.fx + step, 0, 1), fy: focus.fy };
    case 'ArrowUp':
      return { fx: focus.fx, fy: clamp(focus.fy - step, 0, 1) };
    case 'ArrowDown':
      return { fx: focus.fx, fy: clamp(focus.fy + step, 0, 1) };
    default:
      return focus;
  }
}

export type LoupeView = {
  /** CSS background-size of the magnified image. */
  backgroundWidth: number;
  backgroundHeight: number;
  /** Distance from the magnified image's top-left to the loupe's top-left (background-position is the negative). */
  offsetX: number;
  offsetY: number;
  /** The focus actually shown after clamping, normalised. */
  focus: Focus;
  /** The area of the displayed photo the loupe shows, in container coordinates (for the on-photo marker). */
  marker: Rect;
};

function axis(focus: number, extent: number, loupe: number, zoom: number) {
  const bg = extent * zoom;
  // Magnified image smaller than the loupe on this axis: centre it (negative offset), no clamp range.
  const offset = bg <= loupe ? (bg - loupe) / 2 : clamp(focus * bg - loupe / 2, 0, bg - loupe);
  const shown = Math.min(loupe, bg);
  const start = Math.max(offset, 0);
  return {
    bg,
    offset,
    effective: bg > 0 ? (start + shown / 2) / bg : 0.5,
    markerStart: start / zoom,
    markerSize: shown / zoom,
  };
}

/** Crop of the magnified image shown in the loupe, clamped so it never shows outside the image. */
export function loupeView(args: {
  rect: Rect;
  focus: Focus;
  zoom: number;
  loupeW: number;
  loupeH: number;
}): LoupeView {
  const { rect, focus, zoom, loupeW, loupeH } = args;
  const x = axis(focus.fx, rect.w, loupeW, zoom);
  const y = axis(focus.fy, rect.h, loupeH, zoom);
  return {
    backgroundWidth: x.bg,
    backgroundHeight: y.bg,
    offsetX: x.offset,
    offsetY: y.offset,
    focus: { fx: x.effective, fy: y.effective },
    marker: {
      x: rect.x + x.markerStart,
      y: rect.y + y.markerStart,
      w: x.markerSize,
      h: y.markerSize,
    },
  };
}
