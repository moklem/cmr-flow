---
phase: 03-live-extraction-hardening-and-demo
plan: 02
subsystem: testing
tags: [phone-photos, sharp, quality-gate, calibration, exif, devices]

requires:
  - phase: 01-module-b-capture
    provides: lib/client/quality.ts and quality-thresholds.ts (uncalibrated starting values)
provides:
  - scripts/prepare-phone-photos.ts (incoming JPEG to EXIF-free fixture with derived expected.json)
  - scripts/measure-quality.ts (measurePhoto and a measurement table)
  - fixtures/phone-photos/pod-legacy-100003__android-screen.jpg with expected.json (variant screen, safetyGate false)
  - tests/unit/client/quality-calibration.test.ts (pins current thresholds and the one measurement)
  - docs/DEVICES.md (honest calibration table and pending device matrix)
affects: [03-09 eval gate list (screen photo is not a gate fixture), 03-11 live eval, 03-12 real-device checks]

tech-stack:
  added: []
  patterns:
    - "Phone photo naming <sourceStem>__<device>-<variant>.jpg; variant starting with screen marks a monitor photo (captureMedium screen, safetyGate false)"

key-files:
  created:
    - scripts/prepare-phone-photos.ts
    - scripts/measure-quality.ts
    - fixtures/phone-photos/pod-legacy-100003__android-screen.jpg
    - fixtures/phone-photos/pod-legacy-100003__android-screen.expected.json
    - tests/unit/phone-photos.test.ts
    - tests/unit/client/quality-calibration.test.ts
    - docs/DEVICES.md
  modified:
    - lib/client/quality-thresholds.ts
    - .gitignore

key-decisions:
  - "Thresholds are not changed: n=1 screen photo is not a calibration; blur and light pass, and the only rejection (short side 821 < 1000) is an artifact of the already downscaled shared copy"
  - "Screen photos are marked captureMedium screen and safetyGate false in expected.json so they never enter the plan 03-09 refGated list or count as negatives"

patterns-established:
  - "Calibration claims in headers and docs state the sample size and medium; no number is described as calibrated without data that separates pass from fail"

requirements-completed: [NFR-02, NFR-01]

duration: ~25min
completed: 2026-11-18
---

# Phase 3 Plan 02: Phone photos and quality measurement Summary

**A tested prepare script, a measurement script and one committed Android photo of a monitor showing an invented fixture; the client blur and brightness thresholds stay unchanged and are documented as uncalibrated because n=1.**

## Performance

- **Duration:** about 25 min (continuation after the human checkpoint)
- **Completed:** 2026-11-18
- **Tasks:** 3 (Task 1 in 223e851, Task 2 human checkpoint resolved with reduced scope, Task 3 in 7950a52)

## Accomplishments

- Task 1 (earlier, 223e851): `scripts/prepare-phone-photos.ts` with `parsePhotoName`, `deriveExpected`, `targetSize`, HEIC refusal, 1.5 MB limit and an EXIF-free output asserted by test. `phone-photos-incoming/` is gitignored.
- One phone photo converted and committed: `pod-legacy-100003__android-screen.jpg` (821x1091, 249 KB, no EXIF). Its expected file is derived from `fixtures/cmr-images/pod-legacy-100003.expected.json` and carries `origin: "phone-photo"`, `device: "android"`, `variant: "screen"`, `captureMedium: "screen"`, `safetyGate: false`.
- `scripts/measure-quality.ts` exports `measurePhoto(buffer)` and prints variance, luma, short side and the gate decision for each phone photo and the skeleton controls.
- `docs/DEVICES.md` records the calibration table, the waiver, the screen-photo caveats and the pending device matrix (Android Chrome, iPhone Safari 16+, D-18).

## Measured values (Node/sharp sample, 1024 px long side)

| File | Size | Variance | Luma | Decision with current thresholds |
|---|---|---|---|---|
| pod-legacy-100003__android-screen.jpg | 821x1091 | 2853.6 | 154.8 | reject (small): blur and light pass |
| skeleton-sample.jpg (control) | 1240x1754 | 3648.6 | 246.1 | pass |
| skeleton-blurred.jpg (control) | 1240x1754 | 2.0 | 246.4 | reject (blurry) |

Current thresholds: blur variance >= 60, luma 60 to 250, short side >= 1000. The photo passes blur (2854 vs 60) and light (155 within 60..250). It would be rejected only by the short-side rule: the file reached us as a shared copy of 821x1091 px without EXIF, so a messaging app had already downscaled it. A camera original is much larger, so `MIN_SHORT_SIDE` was left unchanged (smallest justified change is none). The monitor photo's variance is inflated by moire and says little about paper.

## Task Commits

1. Task 1: prepare script and tests: 223e851
2. Task 2: human checkpoint, resolved by the user with reduced scope (no commit)
3. Task 3: one screen photo, measurement script, calibration test, DEVICES.md, thresholds header: 7950a52

## Deviations from Plan

### User-decided scope reductions (checkpoint resolution, 2026-11-18)

**1. [User decision] Photo target waived**
- The plan required at least 6 phone photos (3 per phone), including one unsigned negative and one blur file, from printed and partly hand-filled CMRs. The user accepted ONE Android photo of a monitor showing `pod-legacy-100003.jpg` instead. Acceptance numbers (>= 6 files, >= 3 per device, one unsigned and one blur file, `grep UNCALIBRATED` = 0) are waived for this plan and are not met.
- There are no printed-paper photos, no hand-filled prints, no iPhone photo and no blur or unsigned phone variants. Real-device checks are deferred to plan 03-12.

**2. [User decision] No threshold calibration**
- With n=1 the 20 percent margin rule cannot be applied, so thresholds are unchanged. The header of `lib/client/quality-thresholds.ts` still says UNCALIBRATED (replaced the old Phase 4 note with the 2026-11-18 data and the waiver). `tests/unit/client/quality-calibration.test.ts` pins the current thresholds, the one measurement (honestly labelled n=1, screen photo) and the skeleton controls; assertions requiring several devices or a blur/unsigned phone variant were dropped. `tests/unit/client/quality.test.ts` needed no change.

**3. [Rule 2 - Missing critical functionality] Screen photos marked in the expected file**
- **Issue:** the derived expected file would have looked like any safety-gate fixture.
- **Fix:** `deriveExpected` adds `captureMedium: "screen"` and `safetyGate: false` when the variant starts with `screen`; unit test added in `tests/unit/phone-photos.test.ts`. The photo must not appear in the `refGated` list of plan 03-09 and is not a negative.
- **Commit:** 7950a52

### Privacy note

A second photo the user sent was a real third-party CMR from the internet. It was deliberately not used, not converted and not copied anywhere (principle 7). The original of the committed photo stays in the gitignored `phone-photos-incoming/` and was not staged.

## Issues Encountered

None. `pnpm vitest run --project unit tests/unit/client tests/unit/phone-photos.test.ts` (106 tests), `pnpm lint` and `pnpm typecheck` pass. No live OpenRouter calls were made.

## Known Stubs

None. The device matrix in `docs/DEVICES.md` is intentionally pending (filled by plan 03-12).

## Next Phase Readiness

- Plan 03-09 should treat the screen photo as a non-gate, non-negative sample (`safetyGate: false`).
- Plan 03-11 can include it in the live eval as a degraded-capture sample (expected content = source fixture: signed box 24 with stamp, delivery Leeds, 2026-11-01).
- Plan 03-12 must collect real phone photos and `QUALITY_OVERRIDE` values and then calibrate or confirm the thresholds, including whether `MIN_SHORT_SIDE` fits real camera output.

## Self-Check: PASSED

Files and commits verified (see report): the photo, expected file, scripts, tests and DEVICES.md exist; commits 223e851 and 7950a52 exist.
