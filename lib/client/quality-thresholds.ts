/**
 * On-device photo quality thresholds (FR-B-06). ALL values live in this one file.
 *
 * UNCALIBRATED: these are starting values chosen from first principles and the synthetic fixtures.
 * They have NOT been tuned on real phone photos of paper CMRs (sunlight, creased carbon copies,
 * handwriting). Calibrate on 6+ real photos (Phase 4) and log the measured values from
 * QUALITY_OVERRIDE events before relying on them.
 */

/** Long side in px of the downscaled copy that blur and brightness are measured on. */
export const QUALITY_SAMPLE_LONG_SIDE = 1024;

/** Variance of the 3x3 Laplacian (0..255 gray) below this counts as blurry. */
export const BLUR_MIN_VARIANCE = 60;

/** Mean gray level (0..255) below this counts as too dark. */
export const DARK_MAX_LUMA = 60;

/** Mean gray level above this counts as too bright. A white A4 page is legitimately bright. */
export const BRIGHT_MIN_LUMA = 250;

/** Short side in px of the ORIGINAL photo below which text is unlikely to be readable. */
export const MIN_SHORT_SIDE = 1000;
