/**
 * On-device photo quality thresholds (FR-B-06). ALL values live in this one file.
 *
 * STILL UNCALIBRATED (measured 2026-11-18, plan 03-02, user waiver of the 6-photo target): the
 * calibration set is ONE Android photo of a monitor showing an invented fixture (a screen photo,
 * not printed paper). It gives variance 2854 and mean luma 155 (Node/sharp grayscale sample, not the
 * phone canvas), which passes blur and light. There is no iPhone photo, no printed-paper photo and no
 * blur variant from a phone, so the numbers below are unchanged starting values (first principles plus
 * the synthetic fixtures: sharp 3649, blurred twin 2.0). The screen photo's variance is inflated by
 * moire. Real-device checks are deferred to plan 03-12; see docs/DEVICES.md.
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
