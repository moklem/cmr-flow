---
phase: 03-live-extraction-hardening-and-demo
plan: 01
subsystem: infra
tags: [pnpm, serwist, axe-core, esbuild, playwright-webkit, zod, env]

requires:
  - phase: 01-module-b-core
    provides: lib/env.ts schema with lazy proxy and parseEnv test pattern
provides:
  - Exactly pinned devDependencies serwist, @serwist/turbopack, @axe-core/playwright, esbuild
  - Playwright WebKit browser installed locally
  - Env knobs EXTRACTION_TIMEOUT_MS, EXTRACTION_REASONING, EXTRACTION_DEBUG_ERRORS, ARRIVAL_LINK_DAYS, CAPTURE_LINK_DAYS with bounds and defaults
  - .env.example documenting them without key or model slug
affects: [03-04 security and link expiry, 03-05 live client, 03-06 service worker, 03-07 replay client, 03-08 axe and iPhone project]

tech-stack:
  added: [serwist 9.5.13, "@serwist/turbopack 9.5.13", "@axe-core/playwright 4.14.0", esbuild 0.28.2]
  patterns:
    - "New env keys follow the file's own helpers: z.preprocess(emptyToUndefined, ...) with explicit bounds, bool(default)"

key-files:
  created: []
  modified:
    - package.json
    - pnpm-lock.yaml
    - lib/env.ts
    - .env.example
    - tests/unit/env.test.ts
    - playwright.config.ts

key-decisions:
  - "Package legitimacy check delegated: user said 'Please check yourself', the orchestrator verified on the npm registry (2026-11-17) and approved"
  - "EXTRACTION_MODE enum left at mock|live; plan 03-07 owns the replay value"

patterns-established:
  - "Optional tuning knobs that change the request body (EXTRACTION_REASONING) are only sent when set, because require_parameters is on"

requirements-completed: [NFR-01, NFR-08, NFR-09]

duration: 20min
completed: 2026-11-17
---

# Phase 3 Plan 01: Package gate, pinned devDependencies and env knobs Summary

**Four dev packages installed at exact versions after a registry check, WebKit installed, and five bounded env settings (extraction timeout, reasoning, debug errors, link lifetimes) added and tested.**

## Performance

- **Duration:** about 20 min
- **Completed:** 2026-11-17
- **Tasks:** 3 (1 checkpoint resolved, 2 auto)
- **Files modified:** 6

## Accomplishments

- serwist and @serwist/turbopack both at 9.5.13, @axe-core/playwright 4.14.0 and esbuild 0.28.2 as direct devDependencies, no caret; `pnpm install --frozen-lockfile` is green and `lighthouse` is not in package.json
- `pnpm exec playwright install webkit` completed (WebKit 27.2, build 2370)
- `lib/env.ts` carries EXTRACTION_TIMEOUT_MS (5000 to 180000, default 60000), EXTRACTION_REASONING (off|low|medium|high, optional), EXTRACTION_DEBUG_ERRORS (default false), ARRIVAL_LINK_DAYS (default 7) and CAPTURE_LINK_DAYS (default 90), both integers 1 to 365
- `.env.example` documents the five keys as comments, no longer contains any Anthropic or Claude text, keeps `OPENROUTER_API_KEY=` empty and states that free slugs can log prompts (D-04)

## Task 1: Package legitimacy gate

Resolved without a stop. The user told the orchestrator "Please check yourself": user delegated the check to the orchestrator, orchestrator approved on registry evidence (read-only `npm view` plus the downloads API, 2026-11-17):

- serwist 9.5.13 and @serwist/turbopack 9.5.13: github.com/serwist/serwist, single maintainer canhdu, about 1.07 M and 250 k downloads per week, no install scripts. 9.5.14 and 9.5.15 are newer and deliberately not used.
- @axe-core/playwright 4.14.0: dequelabs/axe-core-npm, five Deque maintainers, about 25 M per week.
- esbuild 0.28.2: evanw/esbuild, about 430 M per week, standard `postinstall: node install.js`, already a transitive dependency.
- lighthouse 13.6.0: GoogleChrome/lighthouse, about 7.7 M per week, npx-only, never added to the repo.

Verdict: all five legitimate. pnpm 12's release-age gate did not block any pinned version, and pnpm asked for no additional build-script approval.

## Task Commits

1. **Task 1: package check** - no commit (checkpoint, resolved by the orchestrator)
2. **Task 2: install pinned devDependencies** - `47a9990` (chore)
3. **Task 3: env knobs, .env.example, tests** - `9abae17` (feat; RED run showed 4 failing cases before the implementation, then 17 of 17 passing)
4. **Deviation: Playwright webServer timeout** - `e9a9a88` (chore)

## Files Created/Modified

- `package.json`, `pnpm-lock.yaml` - four new exact-pinned devDependencies
- `lib/env.ts` - five new keys with bounds and one-line comments
- `.env.example` - documentation for the keys, neutral EXTRACTION_MODEL comment
- `tests/unit/env.test.ts` - four new cases (defaults, bounds, empty string, invalid values)
- `playwright.config.ts` - `webServer.timeout` 240_000 to 600_000

## Decisions Made

- The delegated registry check stands in for the "approved" reply required by the plan's acceptance wording.
- EXTRACTION_MODE stays `mock|live`; `replay` is added by plan 03-07 together with the client.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Raised Playwright webServer timeout**
- **Found during:** pre-announced known environment issue (plan 03-03 found the production build exceeds 240 s on this Windows machine)
- **Issue:** `pnpm build && pnpm start` as Playwright webServer times out before the server is up
- **Fix:** `timeout: 240_000` changed to `600_000`; no other change in the file. Plan 03-08 starts from this value.
- **Files modified:** `playwright.config.ts`
- **Commit:** `e9a9a88`

**Total deviations:** 1 (Rule 3). **Impact:** none on scope.

## Issues Encountered

- `pnpm peers check` lists unmet eslint 10 peers of eslint-plugin-import, jsx-a11y and react (from eslint-config-next). Pre-existing and unrelated to the new packages; lint is green. Not touched.
- pnpm downloaded `@swc/core-win32-x64-msvc` as a transitive dependency of the serwist packages. No build-script approval was requested.

## User Setup Required

None.

## Known Stubs

None.

## Threat Flags

None. T-03-SC mitigated (human-style check, exact pins, same version for both serwist packages), T-03-01 (key stays empty in `.env.example`, grep prints 0 for anthropic or claude), T-03-02 (timeout bounded), T-03-03 (non-null link lifetime defaults; consumed by plan 03-04).

## Next Phase Readiness

Plans 03-04 (link expiry, security), 03-05 (timeout, reasoning, debug errors), 03-06 (serwist), 03-07 (replay) and 03-08 (axe, WebKit) can import the packages and read the env keys. Verification run: `pnpm vitest run --project unit tests/unit/env.test.ts` 17 passed, `pnpm lint` and `pnpm typecheck` green.

## Self-Check: PASSED

Commits 47a9990, 9abae17 and e9a9a88 exist; the modified files exist; `grep -c replay lib/env.ts` prints 0.
