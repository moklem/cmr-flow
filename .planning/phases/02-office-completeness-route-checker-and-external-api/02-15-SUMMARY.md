---
phase: 02-office-completeness-route-checker-and-external-api
plan: 15
subsystem: ui
tags: [route-checker, office, next-intl, override, advisory, e2e]
requires:
  - phase: 02-04
    provides: route message namespace (verdict, chip), RouteChip, inbox route column
  - phase: 02-09
    provides: stored routeCheck with override, POST /api/internal/office/cmrs/{id}/route (rerun, override, reset)
  - phase: 02-17
    provides: record page capture point row (left untouched)
provides:
  - Route check tab on the record page (verdict banner, advisory with rules date, countries, reasons with basis and source link, flags)
  - RouteOverride client island (edit transit countries with reason, reset, re-run)
  - lib/route/format.ts (reasonParams, flagParams)
  - EN and DE route messages, route_checked / route_override audit labels
affects: [02-16]
tech-stack:
  added: []
  patterns: ["server-rendered tab parses the stored JSON with the zod schema; one keyed client island for all three POST actions", "ICU params mapped through injected country/date formatters, no country table in code"]
key-files:
  created:
    - lib/route/format.ts
    - components/office/RouteTab.tsx
    - components/office/RouteOverride.tsx
    - tests/unit/route/format.test.ts
    - tests/unit/route/route-messages.test.ts
    - tests/e2e/route-tab.spec.ts
  modified:
    - app/(office)/cmr/[id]/page.tsx
    - messages/en/route.json
    - messages/de/route.json
    - messages/en/verify.json
    - messages/de/verify.json
key-decisions:
  - "The island also serves the 'no check yet' and 'unreadable' states (state null shows only Re-run), so a clerk can always trigger a check"
  - "Source links render only when the stored URL parses as https, on top of rel=noopener noreferrer and target=_blank"
  - "RouteOverride is keyed on the transit list, override time and evaluatedAt so a refresh after save/reset/re-run resets its local state"
requirements-completed: [FR-R-04, FR-R-06]
duration: 50min
completed: 2026-11-10
---

# Phase 2 Plan 15: Route check tab and transit override Summary

Each record page now has a Route check tab that shows the stored verdict for the transport date, the countries crossed, translated reasons with basis and source link, ferry and customs flags, the rules data date and "Advisory, not legal advice" (from lib/legal), and lets a clerk edit the transit list with an audited reason, reset it or re-run the check.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Param formatter, messages and the server-rendered Route check tab (includes the RouteOverride island that the tab mounts) | c741301 |
| 2 | Record page tab and the e2e spec | bc28b71 |

## What was done

- `lib/route/format.ts`: pure `reasonParams` / `flagParams`; `country` and `*Country` keys go through the injected country formatter, `date`, `inForceDate`, `checkedOn` through the date formatter, everything else untouched.
- `RouteTab` (server): `routeCheckResultSchema.safeParse` of the stored JSON; calm states for none and unreadable; verdict banner (`route-verdict`, `data-verdict`), advisory (`route-advisory`, text via `routeAdvisoryKey()` plus the `oldestCheckedOn` date), RULES_STALE banner, inputs line with "from order" / "from CMR, not order", country chips (start, transit with km, end, "edited" chip), countries_only and ferryInferred notices, reasons with basis and https-only source link, flags with icon plus text. Country names via `Intl.DisplayNames` in the viewer's locale, dates via next-intl.
- `RouteOverride` (client): chips with 48 px remove buttons, 2-letter code input validated against the known list (start, end, duplicates rejected inline), reason 3 to 200 characters, Save / Reset / Re-run posting `action: 'override' | 'reset' | 'rerun'`, server error codes mapped to texts in `role="alert"`, `router.refresh()` on success, active override line with who, when and why.
- Page: `routeCheck` and `routeVerdict` added to the select, tab inserted between flags and versions; other tabs and the capture point row unchanged.
- Messages: EN and DE `route.json` (tab, banner, reasons R1 to R7, flags F1 to F4, override, errors), `route_checked` and `route_override` in `verify.json`.

## Verification

- `pnpm vitest run --project unit tests/unit/route/` (13 files, 171 tests) and `tests/unit/legal-labels.test.ts` pass, including the new key-parity, ICU-placeholder and no-legal-claim message tests.
- `pnpm lint`, `pnpm typecheck` and `pnpm build` clean.
- `pnpm exec playwright test tests/e2e/route-tab.spec.ts --project="Pixel 7"`: 1 passed (record A PRINT_REQUIRED with R1, advisory text and rules date, source link target; record B DIGITAL_OK, ZZ refused with nothing written, BA override with reason gives PRINT_REQUIRED with a BA chip and the active override line, kept after reload and re-run, reset back to DIGITAL_OK, audit tab lists both route events with a valid chain, inbox chips of both records, German advisory and banner text).

## Deviations from Plan

**1. [Interpretation] RouteOverride committed with Task 1.** `RouteTab` imports and mounts it, so typecheck of Task 1 needs the file; Task 2 holds the page wiring and the e2e spec.

**2. [Rule 2 - Security] Source links only render when the URL is https.** The plan asks for `rel="noopener noreferrer"`; a stored URL that is not https is skipped (T-02-77 hardening).

**3. [Interpretation] ZZ is rejected client-side** with the inline invalid-code message (the server 422 UNKNOWN_COUNTRY text exists as a fallback). The e2e asserts the inline message.

**5. [Rule 1 - Stale test] `kpi-inbox.spec.ts` asserted the inbox chip is "Not checked".** Since plan 02-09 a matched record gets its route check in a background job, so the chip can already show the stored verdict by then (the spec failed with "Digital OK" in this plan's regression run). The assertion now accepts "Not checked" or any of the three verdict texts. Re-run: 1 passed. `office-review.spec.ts` (6 tests) passed unchanged.

**4. Extra test file** `tests/unit/route/route-messages.test.ts` (key parity EN/DE, placeholders, banner wording) beyond the plan's format test.

## Known Stubs

None.

## Threat Flags

None. T-02-75 to T-02-79 are mitigated as planned (client list validation plus server 422, React-escaped text only and 200-character cap, https-only noopener links, advisory sentence always shown with banner wording free of legal claims, active override line with who, when and why).

## Self-Check: PASSED

Files found: lib/route/format.ts, components/office/RouteTab.tsx, components/office/RouteOverride.tsx, tests/unit/route/format.test.ts, tests/unit/route/route-messages.test.ts, tests/e2e/route-tab.spec.ts. Commits found: c741301, bc28b71.
