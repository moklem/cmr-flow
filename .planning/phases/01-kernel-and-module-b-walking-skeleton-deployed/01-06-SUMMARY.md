---
phase: 01-kernel-and-module-b-walking-skeleton-deployed
plan: 06
subsystem: ui
tags: [nextjs-16, next-intl, indexeddb, idb, canvas, playwright, offline-queue, pwa-field-flow]

requires:
  - phase: 01-03
    provides: POST /api/internal/captures (idempotent by captureKey), capture-links route, thin /s/{token} shell, Button and Chip
  - phase: 01-01
    provides: next-intl cookie locale, LOCALES, LOCALE_NAMES
provides:
  - Field capture flow (language and name, moment, 1-4 pages with reorder, undo and zoom)
  - On-device preprocessing (orientation, 2400 px cap, JPEG 0.85) and pure quality assessment with Retake / Use anyway
  - IndexedDB offline queue with single-flight drain, jittered backoff and exactly-once upload
  - ZoomViewer component reused later by confirm, verify and office
  - POST /api/internal/locale
affects: [01-07, 01-08, 01-11, 01-12]

tech-stack:
  added: []
  patterns:
    - "Client state read through useSyncExternalStore (stored name, queue view, online) so there is no setState-in-effect and no hydration mismatch"
    - "Pure client logic (quality, backoff, classifyResponse) in lib/client with no DOM, unit-tested in the node project"
    - "Queue writes before network; upload is idempotent through the stored captureKey"

key-files:
  created:
    - lib/client/device.ts
    - lib/client/types.ts
    - lib/client/quality.ts
    - lib/client/quality-thresholds.ts
    - lib/client/preprocess.ts
    - lib/client/upload.ts
    - lib/client/queue.ts
    - components/field/FieldHeader.tsx
    - components/field/LanguageList.tsx
    - components/field/LanguageNameStep.tsx
    - components/field/MomentStep.tsx
    - components/field/PagesStep.tsx
    - components/field/QualitySheet.tsx
    - components/field/UploadStatus.tsx
    - components/field/OfflineBanner.tsx
    - components/field/useQueue.ts
    - components/ui/ZoomViewer.tsx
    - app/api/internal/locale/route.ts
    - fixtures/cmr-images/skeleton-blurred.jpg
    - tests/unit/client/quality.test.ts
    - tests/unit/client/backoff.test.ts
    - tests/unit/field-messages.test.ts
    - tests/e2e/helpers.ts
    - tests/e2e/capture-flow.spec.ts
    - tests/e2e/capture-offline.spec.ts
  modified:
    - app/(field)/s/[token]/CaptureShell.tsx
    - app/(field)/s/[token]/page.tsx
    - messages/en/field.json
    - messages/de/field.json
    - messages/en/common.json
    - messages/de/common.json
    - scripts/make-skeleton-fixture.ts
    - tests/e2e/skeleton.spec.ts
    - docs/PROGRESS.md

key-decisions:
  - "Upload uses XMLHttpRequest instead of fetch so the UI-SPEC percentage is real; the 90 s AbortSignal.timeout still applies (with a setTimeout fallback for Chrome < 103)"
  - "Unseen SENT receipts are shown on reopen only before the user starts a new capture; pending items from an earlier visit show in the sticky banner, not as a blocking screen"
  - "A REJECTED capture keeps its photos until the user chooses 'Take new photos' (discard)"
  - "Quality reasons are ordered small, dark, bright, blurry; the sheet heading uses the first, every reason is recorded as an override"

patterns-established:
  - "Field screens never lose photos: write to IndexedDB first, drop photo bytes only after the server acknowledged"
  - "Thresholds for client quality checks live in one file and are labelled uncalibrated"

requirements-completed: [FR-B-01, FR-B-02, FR-B-03, FR-B-04, FR-B-05, FR-B-06, FR-B-07, FR-B-08]

duration: 110min
completed: 2026-11-02
---

# Phase 1 Plan 06: Field capture flow, quality check and offline queue Summary

**A driver picks language and name once, photographs 1-4 pages (orientation-fixed, 2400 px, JPEG 0.85, blur/dark/bright/small prompt), and the capture survives no signal and lost responses through an IndexedDB queue that uploads exactly once.**

## Performance

- **Duration:** about 110 min
- **Completed:** 2026-11-02
- **Tasks:** 3 (two TDD tasks with separate RED commits)
- **Files:** 34 created or modified

## Accomplishments

- F1/F2/F3 of the UI-SPEC: language list with native names (posts the cookie and refreshes), name typed once (validated on submit, focus moves to the field), three 72 px moment buttons with Delivery preselected, page cards with Move up / Move down / Remove, a 6 second Undo snackbar, Add another page disabled at 4, and a native-`<dialog>` ZoomViewer (pinch, double tap, + / - / Reset / Close, pan, Escape). All strings are in EN and DE through next-intl; a unit test keeps the DE key set equal to EN.
- Photos are prepared on the phone and the blurred/dark/bright/small check opens a bottom sheet (Retake photo / Use anyway). Use anyway adds `{page, reason, metric}` with the page number computed at send time; the e2e asserts the stored `captured` event contains `qualityOverrides` with reason `blurry`, and that a 4243x3000 photo with EXIF orientation 6 is stored as an upright JPEG with the long side at most 2400 px.
- Offline queue: the capture is written to IndexedDB before any network attempt. Offline, the banner reads "Waiting for signal. We will send this automatically. 1 capture waiting." and no record exists; after `online` the record arrives once and the photo bytes are gone from the phone. A lost first response (server processed it, phone never heard) is retried by the backoff timer with the same `captureKey`: statuses 201 then 200, one record, one receipt.
- `field.networkError` and `serverError` are restored to the UI-SPEC copy, and are now true.

## Task Commits

1. Task 1: `4de2faa` (feat) - language/name, moment, multi-page flow, ZoomViewer, locale route, capture-flow e2e
2. Task 2 RED: `fdd1178` (test) - failing quality tests
3. Task 2 GREEN: `c60bb76` (feat) - quality.ts, preprocess.ts, QualitySheet, blurred fixture, e2e for override and resize
4. Task 3 RED: `3c7c559` (test) - failing backoff / classifyResponse tests
5. Task 3 GREEN: `467df3e` (feat) - upload.ts, queue.ts, UploadStatus, OfflineBanner, offline e2e
6. Progress notes: `5fbf4c6` (docs)

## Deviations from Plan

**1. [Rule 2 - Correctness] XHR instead of fetch for the upload**
- **Why:** UI-SPEC copy is "Sending your photos... {pct}%"; `fetch` cannot report upload progress. XHR gives a real percentage. The plan's `AbortSignal.timeout(90_000)` is kept (abort listener calls `xhr.abort()`), with a `setTimeout` fallback for Chrome before 103. Routes mocked with `page.route` intercept XHR, so the lost-response test is unaffected.
- **Commit:** 467df3e

**2. [Rule 1 - Bug] Quality test fixtures**
- The first RED-to-GREEN run failed two assertions in my own tests, not in the code: a 4-level checkerboard is also "blurry", and 5 box-blur passes of an 8 px checkerboard keep variance at about 206. The bright case now uses 1 px checks (variance stays high) and the blurry case uses 40 passes. The plan's ratio test (5 passes, ratio above 10) passes unchanged.
- **Commit:** c60bb76

**3. Page card buttons have visible text as their accessible name**
- Removed the `moveUpLabel`/`removePage` aria-label idea: a label that differs from the visible text breaks "label in name". Tests address the buttons inside the card (`listitem`) instead.

**4. Additions beyond the plan text (small)**
- `tests/e2e/helpers.ts` (shared helpers; Playwright discourages importing one spec from another), `tests/unit/field-messages.test.ts` (EN/DE key parity), `components/field/LanguageList.tsx`, `useQueue.ts`, `lib/client/types.ts`, `field.sendPrepFailed` and `field.photoFailed` copy for local failures, `common.close` and zoom labels.

## Deferred / Not Done

- The language step has no "Change language / name" menu beyond the header language button (which offers "Change name"); QR on the Done screen and the "Scan next CMR" button belong to 01-11 as noted in the plan handoff.
- `?mock=` is forwarded as `mockScenario`; the server-side "mock mode only" enforcement is 01-07 (T-01-32).

## Issues / Honest Limits

- **Blur, dark and bright thresholds are UNCALIBRATED.** They live in `lib/client/quality-thresholds.ts` and were only checked against the synthetic fixtures (sharp sample: variance 3678, luma 246.1; blurred twin: variance 1.8, luma 246.4). Real phone photos of paper CMRs (sunlight, creases, handwriting) are needed in Phase 4; until then the values may over- or under-trigger.
- **No real-device test.** Everything ran in Playwright Chromium (Pixel 7 profile) against `next build && next start`. Not verified: the native camera input (`capture="environment"`), WebKit/iOS Safari (the 16.7 MP canvas cap, `createImageBitmap` options on Safari 16, IndexedDB behaviour, 7-day storage eviction), old Android WebViews, and `AbortSignal.timeout` fallback path. WebKit is not in the Playwright projects here.
- The service worker and offline reload do not exist yet, so the queue only helps while the page stays loaded or can be opened. A phone that is offline cannot reopen `/s/{token}` until the PWA plan lands.
- `crypto.subtle` (page sha256) needs a secure context; plain `http://192.168.x.x` dev access will fail at send time. HTTPS and localhost work.
- Multiple tabs may both drain the same item; the server's idempotency makes this harmless, but there is no cross-tab lock.

## Known Stubs

None. The `Done` screen is intentionally minimal (receipt and Check this record link); 01-11 adds QR, Copy number, Check status and Scan next CMR.

## Threat Model Status

- T-01-28 (duplicate on retry): mitigated, lost-response e2e shows 201 then 200 and one record.
- T-01-29: photos are removed from IndexedDB after SENT (asserted in the offline e2e); accepted otherwise.
- T-01-31: single-flight drain, jittered backoff capped at 300 s, 90 s timeout; unit-tested.
- T-01-32: client forwards `?mock=`; server enforcement in 01-07.

## Verification

- `pnpm lint`, `pnpm typecheck`: clean.
- `pnpm test` (unit + integration): 218 passed (was 196).
- `pnpm test:e2e`: 10 passed (health, skeleton, tamper, 5 capture-flow, 2 capture-offline).

## Self-Check: PASSED

- Files verified present: lib/client/{device,types,quality,quality-thresholds,preprocess,upload,queue}.ts, components/field/*.tsx, components/ui/ZoomViewer.tsx, app/api/internal/locale/route.ts, fixtures/cmr-images/skeleton-blurred.jpg, tests/e2e/{capture-flow,capture-offline}.spec.ts.
- Commits verified: 4de2faa, fdd1178, c60bb76, 3c7c559, 467df3e, 5fbf4c6.
