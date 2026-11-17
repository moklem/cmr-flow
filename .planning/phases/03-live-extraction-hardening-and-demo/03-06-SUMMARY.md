---
phase: 03-live-extraction-hardening-and-demo
plan: 06
subsystem: pwa
tags: [serwist, service-worker, offline, pwa, manifest, playwright]

requires:
  - phase: 03-live-extraction-hardening-and-demo
    provides: serwist 9.5.13 and esbuild installed (03-01), CSP with worker-src and manifest-src self (03-04)
provides:
  - sw/sw.ts (explicit strategy list, one shared shell key per prefix)
  - /serwist/sw.js served with Service-Worker-Allowed /, registered from the field layout in production only
  - lib/client/capture-token.ts (tokenFromPathname, useRouteToken) used by the capture and arrival shells
  - installable manifest (id, scope, 192, 512, maskable icons from a neutral generated glyph)
  - tests/e2e/offline-shell.spec.ts (two-token offline reload and cache-content assertions, Chromium)
affects: [03-08 axe and size checks run with the worker present, 03-12 real-device airplane-mode and install checks, 03-13 SPEC 24.14 and PRIVACY.md wording]

tech-stack:
  added: []
  patterns:
    - "Token pages are never cached under their own URL: cacheKeyWillBeUsed maps every /s/<token> and /a/<token> navigation to the fixed key /s/_shell (/a/_shell)"
    - "The route token comes from window.location via useSyncExternalStore, never from useParams (router state of a possibly cached payload)"

key-files:
  created:
    - sw/sw.ts
    - tsconfig.sw.json
    - app/serwist/[path]/route.ts
    - components/field/SwRegister.tsx
    - scripts/make-icons.ts
    - public/icons/icon-192.png
    - public/icons/icon-512.png
    - public/icons/icon-maskable-512.png
    - lib/client/capture-token.ts
    - tests/unit/client/capture-token.test.ts
    - tests/e2e/offline-shell.spec.ts
  modified:
    - next.config.ts
    - tsconfig.json
    - package.json
    - app/(field)/layout.tsx
    - app/manifest.ts
    - app/(field)/s/[token]/CaptureShell.tsx
    - app/(field)/a/[token]/ArrivalShell.tsx

key-decisions:
  - "Strict token-free shell shipped (option A of D-20); the spike passed, so the checkpoint decision (per-URL caching or none) was not needed and ROADMAP criterion 2 and CONTEXT D-20 wording stay as written"
  - "/a/* is covered too: the arrival shell needed one import and one hook swap, same cost as /s/*"
  - "Both prefixes share the cache field-shell (ExpirationPlugin maxEntries 2, one per prefix, 24 h), because two plugin instances with maxEntries 1 on one cache would evict each other"

patterns-established:
  - "Service worker handles only /api (NetworkOnly), /_next/static (CacheFirst), icons and manifest (stale-while-revalidate), /s and /a navigations (NetworkFirst, 3 s); everything else is a plain browser fetch"

requirements-completed: [NFR-03, NFR-02]

duration: about 1 h 10 min (three production builds of 3.5 min each dominate)
completed: 2026-11-18
---

# Phase 3 Plan 06: Scoped service worker and token-free offline shell Summary

**Serwist worker with an explicit strategy list that reopens /s/<token> and /a/<token> offline from one token-free cached shell; the page takes its token from the browser location, proven by an offline e2e that uploads with two different tokens.**

## Performance

- **Tasks:** 2 of 3 executed; Task 3 (checkpoint:decision) ended with "A shipped" because Task 2 passed
- **Files:** 18 created or modified

## Accomplishments

- `sw/sw.ts` has no default cache list and no precache. `/api/` is NetworkOnly, `/_next/static/` CacheFirst (80 entries, 7 days), icons and manifest stale-while-revalidate, and `^/s/[^/]+$` and `^/a/[^/]+$` navigations NetworkFirst with a 3 s timeout. A plugin pair maps every such navigation to `/s/_shell` or `/a/_shell` and only lets a 200 `text/html` response into the cache.
- `SwRegister` lives in the field layout only (not the root layout, so the office never registers it), is disabled outside production, and sets `cacheOnNavigation={false}` and `reloadOnOnline={false}`. `/serwist/sw.js` answers with `Service-Worker-Allowed: /` and `application/javascript` under the 03-04 CSP (worker-src self), checked with curl on the production server.
- The manifest has `id`, `scope`, 192, 512 and maskable icons from a neutral document glyph in the theme colour (no brand asset). `scripts/make-icons.ts` regenerates them.
- `tsconfig.sw.json` (webworker lib) typechecks `sw/`; `pnpm typecheck` runs both projects.
- The offline e2e passes on the production build: open /s/A online, install the worker, reload, wait until `field-shell` holds `/s/_shell`, go offline, open /s/A?order=SHELL-A and /s/B?order=SHELL-B (the address bar keeps the requested URL), queue one capture on each, go online. Both uploads carry their own `x-capture-token`, the two records have their own `captureLinkToken` and their own order hint (so `useSearchParams` also followed the requested URL), and Cache Storage holds no `/api/`, `/status/`, `/v/` entry and no URL containing either token; the only field-shell key is `/s/_shell`.

## Task Commits

1. **Task 1: Build wiring, worker, provider, manifest, icons** - `acf170e`
2. **Task 2: Token-free shell, token from location, offline e2e** - `4ad37fd`
3. **Task 3: Fallback decision** - not needed (strict shell works); no commit

## Spike result (the plan's open question)

RESEARCH assumption A6 held: with the token read from `window.location`, Next 16 hydrates a cached shell of another token without rewriting the URL or the query, and the page works with the requested token. Assumption A7 held: `context.setOffline` plus navigation is served by the worker in Chromium. Nothing token-bearing is cached, so D-20 and ROADMAP criterion 2 are met literally.

## Deviations from Plan

None in the code. Environment notes:

- Each first `pnpm build` after a source change ended with `SecurityFatalError` (a Next.js security-upgrade recommendation printed by the build, exit 1); the identical retry succeeded every time. The suggested `next upgrade --agent=security` command was not run, per instructions. The recommendation is passed to the user in the report. This also stopped Playwright's own webServer start once, so the production server was started by hand with the e2e env (as the environment notes allow) and stopped afterwards.
- The plan's build log prints "143 precache entries" because serwist always globs `.next`; the worker never reads `self.__SW_MANIFEST`, so nothing is precached (verified: the bundle has no precache list).

## Verification

- `pnpm typecheck`, `pnpm lint`: pass
- `pnpm vitest run --project unit tests/unit/client/capture-token.test.ts`: 5 passed
- `playwright test offline-shell capture-offline capture-flow arrival-capture --project="Pixel 7"`: 13 passed (the full suite was not run; the other specs open fresh contexts, so they only meet the worker after their first field page load)

## Known Stubs

None.

## Threat Flags

None beyond the plan's register: T-03-22 to T-03-24 and T-03-26 are mitigated and asserted by the e2e or grep checks; T-03-25 (token visible only inside the cached shell body on the same device, 24 h, one entry per prefix) is accepted and still to be written into PRIVACY.md and SPEC 24.14 by plan 03-13. A `/c/*` shell is Phase 4.

## Self-Check: PASSED

Created files exist (sw/sw.ts, app/serwist/[path]/route.ts, components/field/SwRegister.tsx, lib/client/capture-token.ts, tests/e2e/offline-shell.spec.ts, three icons) and commits acf170e and 4ad37fd exist.
