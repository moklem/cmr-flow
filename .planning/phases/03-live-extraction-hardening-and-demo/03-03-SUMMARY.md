---
phase: 03-live-extraction-hardening-and-demo
plan: 03
subsystem: i18n
tags: [next-intl, i18n, dutch, polish, icu-plural, vitest, playwright, legal-labels]

requires:
  - phase: 01-module-b-core
    provides: EN and DE driver catalogues, field-de.spec.ts, legal-labels forbidden-phrase test
provides:
  - Dutch and Polish driver catalogue (field, status, verify, legal, common) complete next to the existing arrival and captureSheet files
  - i18n-parity.test.ts (key set, ICU arguments, plural forms, untranslated values) for nl and pl over seven driver namespaces
  - NL and PL stems in FORBIDDEN_PHRASES, route advisory test over en, de, nl, pl
  - field-nl.spec.ts and field-pl.spec.ts at 360x640 with no-scroll assertions
affects: [03-08 accessibility and size assertions, 03-13 demo, any later driver screen that adds a key]

tech-stack:
  added: []
  patterns:
    - "Parity test reads messages/ straight from disk, not through loadMessages(), so the deep-merge fallback to EN cannot hide a gap"

key-files:
  created:
    - tests/unit/i18n-parity.test.ts
    - messages/nl/field.json
    - messages/nl/status.json
    - messages/nl/verify.json
    - messages/nl/legal.json
    - messages/nl/common.json
    - messages/pl/field.json
    - messages/pl/status.json
    - messages/pl/verify.json
    - messages/pl/legal.json
    - messages/pl/common.json
    - tests/e2e/field-nl.spec.ts
    - tests/e2e/field-pl.spec.ts
  modified:
    - lib/legal/labels.ts
    - tests/unit/legal-labels.test.ts
    - tests/e2e/helpers.ts

key-decisions:
  - "NL and PL are machine-translated by Claude with no human check; every test and spec header says so (D-10), nothing in the UI claims otherwise"
  - "Words that are spelled the same in English and Dutch or Polish (Status, System, Later, Contact: {value}) are on a small allow-list in the parity test instead of being forced into artificial synonyms"
  - "Dutch done-screen copy was shortened (receiptBody, qrCaption) because the QR height is calibrated to the English line count; layout code was not touched"

patterns-established:
  - "Measure the receipt screen after dismissing the contact sheet (as attestation.spec.ts does); the first [data-screen-body] in the DOM is the receipt behind the sheet"

requirements-completed: [NFR-05]

duration: ~95min
completed: 2026-11-17
---

# Phase 3 Plan 03: NL and PL driver-screen translation Summary

**Dutch and Polish driver catalogues (199 keys each) with a disk-level parity test for keys, ICU arguments and four Polish plural forms, NL/PL over-claim stems in the forbidden-phrase list, and two 360x640 no-scroll e2e specs.**

## Performance

- **Duration:** about 95 min (the Next production build takes 4+ minutes on this machine and dominated the e2e runs)
- **Completed:** 2026-11-17
- **Tasks:** 3
- **Files:** 16 (13 created, 3 modified)

## Accomplishments

- Parity test over `field, status, verify, legal, common, arrival, captureSheet` for nl and pl: identical key set to EN, identical ICU argument names, `one/few/many/other` in every Polish plural and `one/other` in Dutch, and no value left in English except a short allow-list. It was written red first (10 failing suites: 5 namespaces x 2 languages) and is green now.
- `FORBIDDEN_PHRASES` gained five Dutch and five Polish stems; the route advisory loop in `legal-labels.test.ts` now covers en, de, nl, pl and requires a non-empty advisory text in each (T-03-08).
- `legal.paperLabel` reads "Gecontroleerde digitale kopie" (NL) and "Zweryfikowana kopia cyfrowa" (PL), and both sublines state that it is not an eCMR; `digitalLabel` keeps the "eCMR-ready" wording.
- The capture flow, receipt and status page run in Dutch and Polish at 360x640 without vertical scrolling (checked on the photo check, pages and signature and receipt screens).

## Task Commits

1. **Task 1: Parity test and NL/PL forbidden phrases (red)** - `2c0e810` (test)
2. **Task 2: Dutch driver catalogue and field-nl e2e spec** - `bca502b` (feat)
3. **Task 3: Polish driver catalogue and field-pl e2e spec** - `9cab4e4` (feat)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] E2E contact-sheet helper only knew EN and DE**
- **Found during:** Task 2
- **Issue:** `dismissContactSheet` in `tests/e2e/helpers.ts` clicks `Not now|Später`; the NL and PL sheets say "Niet nu" and "Nie teraz", so the new specs could not leave the receipt.
- **Fix:** extended the regex to `Not now|Später|Niet nu|Nie teraz`.
- **Files modified:** `tests/e2e/helpers.ts`
- **Commit:** `bca502b`

**2. [Rule 1 - Bug in plan wording] Task 1 verify needed legal-labels to stay green before nl/pl legal.json existed**
- **Found during:** Task 1
- **Issue:** Extending the locale loop to nl and pl makes `readFileSync` throw while those files do not exist, but Task 1 requires the legal-labels test to pass.
- **Fix:** the Task 1 commit skipped missing files with a TEMP comment; Task 3 removed the skip so the final test requires all four advisory texts.
- **Commits:** `2c0e810`, `9cab4e4`

**3. [Rule 1 - Layout] Dutch receipt screen scrolled by 12 px**
- **Found during:** Task 2 (field-nl.spec.ts)
- **Issue:** with the long Dutch copy the receipt body was 448 px against 436 px. The QR size is calibrated to the English line count.
- **Fix:** shortened the copy only (`receiptBody` "Bewaar dit nummer als bewijs.", `qrCaption` "Scan voor dit dossier"). No layout code changed, as the plan requires.
- **Files modified:** `messages/nl/field.json`
- **Commit:** `bca502b`

### Plan acceptance details not met literally

- The acceptance line `grep -c "few" messages/pl/field.json >= 3` assumes a third plural in field.json. EN field.json has only two plural strings (`sendCmr`, `queuedBanner`); the third is `status.pagesValue`. All three Polish plurals contain `few` and `many` (the parity test enforces it), so the intent holds.
- The parity allow-list is larger than the plan's list (Status, System, Later, Contact: {value}): these are correct Dutch or Polish spellings that happen to equal the English text.

## Issues Encountered

- `playwright test` starts with `pnpm build && pnpm start` and a 240 s webServer timeout; the production build here takes longer, so the first run timed out. I built once, started `pnpm start` by hand on port 3100 with the e2e env (config has `reuseExistingServer`), ran the specs, then stopped the server. Message files are read at request time, so catalogue edits did not need a rebuild. Worth knowing for later e2e plans on this machine.
- One full `pnpm vitest run --project unit` run showed a single failing test in an unrelated file while lint and tsc were running in parallel; an immediate rerun passed all 823 tests (67 files). Treated as load-related flakiness, not caused by this plan.

## Known Stubs

None. Every NL and PL driver key has a real translation; the office namespaces (admin, arrivals, captureLinks, fields, flags, kpi, office, route) intentionally stay EN and DE (D-09) and fall back to English for NL and PL.

## Threat Flags

None. No new endpoints, auth paths or schema.

## Notes for the user

- NL and PL have not been read by a native speaker (D-10). Before the 2026-12-09 pitch, a quick read of `messages/nl/field.json`, `messages/pl/field.json` and the two `legal.json` files by a speaker would be cheap insurance, though the plan does not require it.

## Self-Check: PASSED

- Files exist: all ten message files, `tests/unit/i18n-parity.test.ts`, `tests/e2e/field-nl.spec.ts`, `tests/e2e/field-pl.spec.ts`.
- Commits exist: `2c0e810`, `bca502b`, `9cab4e4`.
- Checks run: i18n-parity, legal-labels and field-messages unit tests green; full unit suite 823/823 on rerun; field-de, field-nl, field-pl specs green on Pixel 7; `pnpm lint` and `pnpm typecheck` clean.
