# Devices and photo-quality calibration

Status as of 2026-11-18 (plan 03-02). Honest summary: **the quality thresholds are uncalibrated.**

The plan asked for at least six photos of printed invented CMRs from an Android phone and an iPhone. By user decision (2026-11-18) that target was waived and a single photo was accepted. The calibration set is therefore:

- **1 Android photo of a monitor** (a screen photo, not printed paper) showing the invented fixture `pod-legacy-100003.jpg`, with moire, glare, a dark surround and a visible taskbar.
- No iPhone photo, no printed-paper photo, no hand-filled print, no blur or unsigned phone variant.

With n=1 a threshold calibration is not meaningful, so `lib/client/quality-thresholds.ts` keeps its starting values (blur variance >= 60, mean luma 60 to 250, short side >= 1000 px, sample 1024 px). `tests/unit/client/quality-calibration.test.ts` pins these values and the one measurement, nothing more.

Real-device checks (camera capture, offline queue, install, the `QUALITY_OVERRIDE` values logged on the phones) are deferred to plan 03-12.

## Calibration table

Measured with `pnpm tsx scripts/measure-quality.ts` on a Node/sharp grayscale sample of 1024 px long side. The phone measures on a canvas, so values on real devices will differ somewhat. Plan 03-12 compares them with the `QUALITY_OVERRIDE` values logged on the phones.

| Photo | Device | Medium | Size | Variance | Mean luma | Decision with current thresholds |
|---|---|---|---|---|---|---|
| `pod-legacy-100003__android-screen.jpg` | Android | monitor (screen) | 821x1091 | 2853.6 | 154.8 | reject (small): blur and light pass, only the short side (821 < 1000) fails |
| `skeleton-sample.jpg` (control, synthetic) | none | generated | 1240x1754 | 3648.6 | 246.1 | pass |
| `skeleton-blurred.jpg` (control, synthetic) | none | generated | 1240x1754 | 2.0 | 246.4 | reject (blurry) |

Reading the table:

- The screen photo is sharp and evenly lit for the blur and brightness rules. Its variance is inflated by moire from the monitor pixel grid, so it says little about how paper behaves.
- It arrived as a shared copy of 821x1091 px without EXIF, so a messaging app or share sheet had already downscaled it. The short-side rule rejects it. A camera original is typically 3000 px or more on the long side. This is a property of how the sample reached us, not evidence against `MIN_SHORT_SIDE`, so the rule was left unchanged.
- There is no margin analysis between passing and failing phone photos because there is no failing phone photo. The 20 percent separation rule of the plan could not be applied.

## Safety-gate and eval use

The photo's `.expected.json` carries `captureMedium: "screen"` and `safetyGate: false`. It is not a negative and must not appear in the `refGated` list of plan 03-09. Its expected content equals the source fixture (signed box 24 with stamp, delivery Leeds, date 2026-11-01).

A second photo that the team received was a real third-party CMR from the internet. It was deliberately not used and not copied anywhere (principle 7: invented data only).

## Device matrix (decision D-18)

Pending. To be filled in plan 03-12.

| Device | OS | Browser | Date | Camera capture | Offline queue | Install | Result |
|---|---|---|---|---|---|---|---|
| Android phone | pending | Chrome | pending | pending | pending | pending | pending |
| iPhone | iOS 16+ | Safari | pending | pending | pending | pending | pending |
