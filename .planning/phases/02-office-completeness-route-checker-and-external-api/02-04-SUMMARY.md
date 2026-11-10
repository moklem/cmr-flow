---
phase: 02-office-completeness-route-checker-and-external-api
plan: 04
subsystem: ui
tags: [kpi, inbox, next-intl, auto-refresh, europe-berlin]
requires:
  - phase: 02-01
    provides: CmrRecord.routeVerdict column
provides:
  - berlinDayStart, medianMinutes and loadKpis (pure plus SQL)
  - KPI strip, 30 s AutoRefresh island and RouteChip in the inbox
  - kpi and route message namespaces (EN, DE)
affects: [02-09, 02-15]
tech-stack:
  added: []
  patterns: ["server page renders KPI strip and table, one router.refresh() updates both"]
key-files:
  created:
    - lib/office/kpi.ts
    - components/office/KpiStrip.tsx
    - components/office/AutoRefresh.tsx
    - components/office/RouteChip.tsx
    - messages/en/kpi.json
    - messages/de/kpi.json
    - messages/en/route.json
    - messages/de/route.json
    - tests/unit/office/kpi.test.ts
    - tests/integration/kpi.test.ts
    - tests/e2e/kpi-inbox.spec.ts
  modified:
    - lib/office/inbox-query.ts
    - components/office/InboxTable.tsx
    - app/(office)/inbox/page.tsx
    - tests/integration/inbox-query.test.ts
key-decisions:
  - "Open-by-flag counts and median are computed per request in SQL, not cached (cheap queries, single instance)"
  - "A KPI query failure logs and hides the strip; the inbox still renders"
patterns-established:
  - "Integration tests that need exact 'today' counts use a fixed far-future `now` and raw UPDATE of capturedAt/decidedAt; global counts are asserted as deltas against a baseline"
requirements-completed: [FR-O-06]
duration: 40min
completed: 2026-11-10
---

# Phase 2 Plan 04: KPI strip, auto refresh and route chip Summary

Inbox KPI header (records captured today, median minutes capture to approval, open reviews per flag linking to `/inbox?flag=CODE`) on the Europe/Berlin calendar day, refreshed together with the table every 30 s, plus a route verdict chip column ready for plans 09 and 15.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Berlin-day, median and loadKpis (pure functions, then SQL) | f930cef |
| 2 | KPI strip, auto-refresh, route chip column, messages, e2e spec | 6b957c4 |

## What was done

- `lib/office/kpi.ts`: `berlinDayStart` (Intl two-pass offset method, correct on 2026-03-29 and 2026-10-25), `medianMinutes`, `loadKpis` with `unnest("flagCodes")` and `::int` so no BigInt reaches JSON. `noFlag` and `openTotal` come from `count`; approved-today rows fetch only `capturedAt` and `decidedAt`.
- `queryInbox` now selects the `routeVerdict` projection column (not the JSON).
- `AutoRefresh` (client island) calls `router.refresh()` every 30 s only while the tab is visible and once when it becomes visible.
- `KpiStrip` (server component, `data-testid` `kpi-records-today`, `kpi-median`, `kpi-open`, `kpi-flag-chip`), links 48 px high, flags URL-encoded.
- `RouteChip`: DIGITAL_OK ok, PRINT_RECOMMENDED warn, PRINT_REQUIRED bad; null or unknown string shows muted "Not checked".
- `InboxTable` has a Route column after Flags (`data-testid="route-chip"`), all existing testids kept.
- Inbox page loads KPIs in its own try/catch (T-02-13: still behind `requireOfficePage('clerk')`).

## Verification

- `pnpm vitest run --project unit tests/unit/office/kpi.test.ts`: 8 passed.
- `pnpm vitest run --project integration tests/integration/kpi.test.ts tests/integration/inbox-query.test.ts`: 16 passed.
- `pnpm lint`, `pnpm typecheck` clean; `pnpm test:unit`: 45 files, 551 tests passed.
- `pnpm exec playwright test tests/e2e/kpi-inbox.spec.ts --project="Pixel 7"`: passed (page.clock fast-forward of 31 s drove the refresh; no real-time wait needed).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] E2E login needed a longer URL wait**
- **Found during:** Task 2
- **Issue:** On the first cold request after a fresh build the login redirect took more than the default 5 s `toHaveURL` timeout.
- **Fix:** The spec's login helper waits up to 20 s for `/inbox`.
- **Files modified:** tests/e2e/kpi-inbox.spec.ts
- **Commit:** 6b957c4

**2. Viewport:** the spec sets a 1280x800 viewport (as the other office specs do) while still using the Pixel 7 project for the browser engine, because the office is a desktop surface.

## Known Stubs

None. The route chip shows "Not checked" until plans 09 and 15 write `routeVerdict`; that is the intended state (D-07).

## Threat Flags

None.

## Self-Check: PASSED

Files found: lib/office/kpi.ts, components/office/KpiStrip.tsx, AutoRefresh.tsx, RouteChip.tsx, messages (kpi, route, EN and DE), tests. Commits found: f930cef, 6b957c4.
