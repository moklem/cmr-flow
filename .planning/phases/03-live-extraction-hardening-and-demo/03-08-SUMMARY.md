---
phase: 03-live-extraction-hardening-and-demo
plan: 08
subsystem: testing
tags: [playwright, axe-core, accessibility, webkit, ci, wcag, touch-targets]

requires:
  - phase: 03-live-extraction-hardening-and-demo
    provides: "@axe-core/playwright and the WebKit browser (03-01), NL and PL driver screens (03-03), CSP (03-04), offline shell (03-06)"
provides:
  - tests/e2e/helpers/a11y.ts (expectAxeClean, expectTargets48, expectBaseFont, expectTextFloor, expectOnePrimary)
  - tests/e2e/a11y-driver.spec.ts over every driver screen (EN) and the long screens in DE, NL, PL at 360x640
  - 16 px floor on the contact note and the four page actions, header and thumbnails trimmed so the photo keeps 200 px
  - Playwright project "iPhone SE" (WebKit subset) and ALLOW_DEMO_RESET in the e2e web server env
  - four tagged scenarios (@scenario1, 2, 5, 6) and a named CI step for them
affects: [03-10 demo reset spec (flag already set), 03-12 real-device checks, 03-13 SPEC 24.14 wording]

tech-stack:
  added: []
  patterns:
    - "One checkScreen() runs axe, 48 px, 18 px, 16 px floor and one-primary on a screen state; dialogs are measured on their own"
    - "Project-level grepInvert in playwright.config.ts documents which tests stay Chromium only, with the reason next to the regex"

key-files:
  created:
    - tests/e2e/helpers/a11y.ts
    - tests/e2e/a11y-driver.spec.ts
  modified:
    - tests/e2e/helpers.ts
    - components/field/ContactSheet.tsx
    - components/field/PagesScreen.tsx
    - components/field/FieldHeader.tsx
    - components/field/VerifyQr.tsx
    - playwright.config.ts
    - .github/workflows/ci.yml
    - tests/e2e/scan-pod-clean.spec.ts
    - tests/e2e/scan-pod-unsigned.spec.ts
    - tests/e2e/office-edit-verify.spec.ts
    - tests/e2e/tamper.spec.ts

key-decisions:
  - "Page actions (Earlier, Later, Retake, Remove) moved from one row of four to a 2 x 2 grid at 16 px: Dutch Verwijderen does not fit a quarter of 360 px"
  - "The header (48 px) and the thumbnails (48 px) were trimmed by 8 px each so the pages preview stays at least 200 px at 360x640 (attestation spec threshold untouched)"
  - "Verify QR formula 100dvh - 31.5rem (was 30.5rem) so the German receipt fits 360x640; copy was not changed"
  - "QR sheets are measured on the printable sheet; the desktop office navigation (40 px items) is not a driver screen, axe still runs on the whole page"

patterns-established:
  - "Primary action marker is the bg-accent token on a button or link; selected radios are excluded; when a modal is open only the modal counts"

requirements-completed: [NFR-04, NFR-09, NFR-02]

duration: about 110 min (production builds of 2 to 5 min dominate each e2e run)
completed: 2026-11-18
---

# Phase 3 Plan 08: Accessibility and size assertions, iPhone WebKit subset, named scenarios Summary

**One spec measures every driver screen against axe WCAG A and AA, 48 px targets, the 18 px body and the 16 px text floor in four languages; the two text-sm spots and two further layout findings are fixed; CI runs the four tagged scenarios as their own step plus a 29-test iPhone SE WebKit subset.**

## Accomplishments

- `tests/e2e/helpers/a11y.ts` exports the five assertions. `a11y-driver.spec.ts` visits language and name, language dialog, moment, quality sheet, photo check, pages and signature, queued banner, contact sheet, receipt, status page, verify page, arrival page and both QR sheets in EN, then photo check, pages and signature, contact sheet and receipt in DE, NL and PL at 360x640 with no-scroll checks.
- axe found no WCAG A or AA violation on any screen, with and without the CSP and the worker; the red findings were all size findings (below).
- Chromium: 35 of 35 in the field spec family (a11y, capture-flow, field-de/nl/pl, driver-contact, attestation). Scenarios: 4 of 4. iPhone SE: 29 passed, 1 skipped (office QR sheets run on Chromium only).

## First (red) run of Task 1

Run against the production build before any fix, Pixel 7: 2 passed, 6 failed.

| Screen | Finding |
|--------|---------|
| Pages and signature (EN, DE, NL, PL) | four action labels (Earlier/Later/Retake/Remove and translations) at 14 px |
| Contact sheet (EN) | "Only the office sees it..." at 14 px |
| QR sheet (office) | office navigation items 40 px high (scoped out, see deviations) |

Hidden behind the first findings, the later run showed two more: the German receipt scrolled by 12 px (448 vs 436 px) and, after the 2 x 2 action grid, the pages preview fell to 188 px (attestation spec requires 200 px at 360x640).

## Task Commits

1. **Task 1: a11y helper and driver-screen spec (red)** - `be4ed8c`
2. **Task 2: fixes** - `d9a2a3f`
3. **Task 3: iPhone SE project, scenario tags, CI** - `a688f49`

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Layout] Four action labels cannot be 16 px in one row**
- **Found during:** Task 2
- **Issue:** replacing `text-sm!` by `text-base!` alone overflows: a quarter of 360 px is about 76 px, "Verwijderen" needs about 90 px.
- **Fix:** 2 x 2 grid with the icon next to the label (the plan allows layout changes but not a smaller font).
- **Files:** components/field/PagesScreen.tsx
- **Commit:** d9a2a3f

**2. [Rule 1 - Regression] The 2 x 2 grid cost the photo 48 px**
- **Found during:** Task 2 (attestation.spec.ts, pages preview 188 px vs 200 px minimum at 360x640)
- **Fix:** thumbnails `h-14` to `h-12`, header `min-h-14 py-1` to `min-h-12` (both stay at 48 px targets). Result: 204 px at 360x640, 408 px at 390x844. No threshold was changed.
- **Files:** components/field/PagesScreen.tsx, components/field/FieldHeader.tsx
- **Commit:** d9a2a3f

**3. [Rule 1 - Bug] German receipt scrolled at 360x640**
- **Found during:** Task 2 (new DE receipt measurement; the older field-de spec never measured the receipt)
- **Fix:** QR size formula `calc(100dvh - 31.5rem)` (was 30.5rem) in VerifyQr; the QR is 136 px at 640 px height, still above its 128 px minimum. Copy untouched (03-03 shortened Dutch copy for the same reason; layout was preferred here as the plan asks).
- **Files:** components/field/VerifyQr.tsx
- **Commit:** d9a2a3f

**4. [Rule 3 - Blocking] WebKit subset needed an exclusion list**
- **Found during:** Task 3 (first iPhone SE run: 29 passed, 5 failed)
- **Issue and decision:** the plan lists `arrival-capture`, `attestation` and `capture-offline` in the subset, but five tests inside them cannot run on WebKit: three office tests (the login form stays disabled because WebKit hydrates after Playwright filled it; office pages stay Chromium only anyway), `all driver screens fit at Pixel 7 (412x915)` (uses the device default viewport, 375x667 here; the 360x640 and 390x844 variants do run) and `a lost response is retried` (Playwright's WebKit does not surface an abort after `route.fetch()` to the page, so no error banner appears; the queue retry is proven on Chromium and the first offline test passes on WebKit).
- **Fix:** `grepInvert` on the iPhone SE project with the reasons written next to the regex. Second run: 29 passed, 1 skipped.
- **Files:** playwright.config.ts
- **Commit:** a688f49

**5. [Scope] QR sheets measured on the sheet, not the office chrome**
- The office navigation has 40 px items (desktop surface, minimum viewport 1024 px); it is not a driver screen. `smallTargets` got an optional subtree argument and the QR sheet checks use `[data-testid=capture-sheet]` and `[data-testid=arrival-sheet]`. axe runs on the whole page. The Print button counts as the one primary of those sheets.

### Process notes

- A first background run was started twice by mistake (a subshell and a direct call); the log of that run was overwritten. All results quoted above come from clean single runs afterwards.
- The first build after changing source takes 2 to 5 minutes; every e2e result here is from a fresh production build started by Playwright itself (Next 16.4.6 did not fail the build).

## Known Stubs

None.

## Threat Flags

None. `ALLOW_DEMO_RESET` is set only in the Playwright web server env, which also pins DATABASE_URL to the `_e2e` database (T-03-31). T-03-32 is mitigated: the assertions run in the default suite and on the iPhone subset in CI. CI uses the TEST-ONLY secrets already in the config (T-03-33).

## Notes for the user

- NL and PL are machine-translated; the spec only proves they fit and stay readable.
- The iPhone subset runs on a current Playwright WebKit. Real iOS 16 Safari, camera capture and airplane mode remain plan 03-12.
- CI builds the app twice (once per Playwright invocation: scenario step, full suite). Acceptable for a student project; merge the steps if CI minutes matter.

## Self-Check: PASSED

Created files exist (tests/e2e/helpers/a11y.ts, tests/e2e/a11y-driver.spec.ts) and commits be4ed8c, d9a2a3f and a688f49 exist.
