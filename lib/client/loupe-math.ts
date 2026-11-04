/**
 * Pure geometry for the rectangular magnifier on the photo check screen (SPEC 24.6). DOM-free so it
 * can be unit-tested. The photo is the already preprocessed, EXIF-correct JPEG, so its natural size
 * is the displayed orientation. Focus is normalised 0..1 in image space; everything else is CSS px.
 * The magnifier is FIXED on the photo centre: a movable focus (drag, keys) confused drivers.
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

export type LoupeView = {
  /** CSS background-size of the magnified image. */
  backgroundWidth: number;
  backgroundHeight: number;
  /** Distance from the magnified image's top-left to the loupe's top-left (background-position is the negative). */
  offsetX: number;
  offsetY: number;
  /** The focus actually shown after clamping, normalised. */
  focus: Focus;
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
  };
}

/** The fixed magnifier shows the photo centre. */
export const FIXED_FOCUS: Focus = { fx: 0.5, fy: 0.5 };
/** The magnifier is landscape 4:3 and about this share of the drawn photo width. */
export const LOUPE_WIDTH_SHARE = 0.42;

/**
 * Size and crop of the fixed magnifier for the drawn photo `rect`: 4:3, at most 42 % of the photo
 * width and 60 % of its height, showing the photo centre at 3x. It takes no focus on purpose
 * (SPEC 24.6). Null while the photo is not measured yet.
 */
export function fixedLoupe(rect: Rect): { loupeW: number; loupeH: number; view: LoupeView } | null {
  if (!(rect.w > 0) || !(rect.h > 0)) return null;
  const loupeW = Math.round(Math.min(rect.w * LOUPE_WIDTH_SHARE, ((rect.h * 0.6) / 3) * 4));
  const loupeH = Math.round((loupeW * 3) / 4);
  if (loupeW <= 0 || loupeH <= 0) return null;
  return { loupeW, loupeH, view: loupeView({ rect, focus: FIXED_FOCUS, zoom: LOUPE_ZOOM, loupeW, loupeH }) };
}
