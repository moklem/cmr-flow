---
phase: 03-live-extraction-hardening-and-demo
plan: 04
subsystem: security
tags: [csp, security-headers, rate-limit, link-expiry, privacy, nextjs, vitest, playwright]

requires:
  - phase: 03-live-extraction-hardening-and-demo
    provides: ARRIVAL_LINK_DAYS and CAPTURE_LINK_DAYS env keys (plan 03-01)
provides:
  - Pure buildSecurityHeaders({dev, https}) wired into next.config.ts (CSP without nonce, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, HSTS over https), poweredByHeader off
  - enforcePublicLookupLimit(request, bucket) with three per-IP buckets (lookup 120, status 300, file 60 per minute) on the four public GET routes
  - Non-null link expiry: arrivals 7 days, capture links 90 days, optional expiresInDays on the admin route, Demo dock renewed on every seed
  - docs/PRIVACY.md Phase 3 section and a no-geolocation source-scan test
affects: [03-06 service worker (adds its own next.config wrapper after the header module), 03-08 accessibility specs, 03-12 deploy, 03-13 demo]

tech-stack:
  added: []
  patterns:
    - "next.config.ts imports lib modules with a relative path (the @/ alias does not resolve there)"
    - "Limiter helpers take an injected limiter map and trusted-hop count so unit tests need no environment"

key-files:
  created:
    - lib/security/headers.ts
    - tests/unit/security/headers.test.ts
    - tests/e2e/security-headers.spec.ts
    - tests/integration/public-get-rate-limit.test.ts
    - tests/unit/privacy-geo.test.ts
  modified:
    - next.config.ts
    - lib/api/rate-limit.ts
    - app/api/internal/capture-links/[token]/route.ts
    - app/api/internal/arrivals/[token]/route.ts
    - app/api/internal/captures/[statusToken]/route.ts
    - app/api/internal/files/[token]/[fileId]/route.ts
    - lib/office/capture-links.ts
    - lib/arrivals/logic.ts
    - lib/arrivals/schema.ts
    - lib/office/arrivals.ts
    - lib/api/v1/spec/paths.ts
    - app/api/internal/office/capture-links/route.ts
    - prisma/seed.ts
    - docs/PRIVACY.md
    - docs/API.md
    - tests/e2e/api-docs.spec.ts
    - tests/unit/api/rate-limit.test.ts
    - tests/unit/arrivals/logic.test.ts
    - tests/integration/capture-links.test.ts
    - tests/integration/arrivals.test.ts
    - tests/integration/seed.test.ts

key-decisions:
  - "Static 'unsafe-inline' CSP, no nonce (D-20); 'unsafe-eval' only when dev is true, asserted absent in the production e2e"
  - "Rate-limit key is the client IP only (not the token) so enumeration across many tokens stays limited; limiters skipped when no trusted client address exists, as on the upload route"
  - "/v/{token} page is not rate limited: server component, accepted because tokens are 256-bit"
  - "buildArrival stays pure: the default lifetime is a parameter (default 7), createArrival passes env.ARRIVAL_LINK_DAYS"

patterns-established:
  - "CSP e2e: a securitypolicyviolation listener registered with addInitScript, visited over all field, office and docs pages"

requirements-completed: [NFR-06, NFR-07]

duration: ~90min
completed: 2026-11-17
---

# Phase 3 Plan 04: Security headers, public lookup limits, link expiry and privacy Summary

**Static no-nonce CSP and the full security header set on every response (zero violations on eight page types), three per-IP rate-limit buckets on the public token lookups, non-null link expiry defaults, and a Phase 3 PRIVACY.md section backed by a no-geolocation scan test.**

## Performance

- **Duration:** about 90 min (the production build takes about 4 minutes on this machine)
- **Completed:** 2026-11-17
- **Tasks:** 3
- **Files:** 26 (5 created, 21 modified)

## Accomplishments

- `lib/security/headers.ts` builds the CSP (`default-src 'self'`, inline script and style allowed, `frame-ancestors 'none'`, `object-src 'none'`, `upgrade-insecure-requests` only over https) and the other headers; HSTS only in production over https. `next.config.ts` uses it and sets `poweredByHeader: false`.
- `tests/e2e/security-headers.spec.ts` asserts every header and the missing `x-powered-by`, and records zero CSP violations on /api-docs, /login, /s/<token>, /a/<token>, /status/<token>, /v/<token>, /inbox and a record page.
- Public GET lookups are limited per IP in separate buckets. Five phones polling every 2 seconds (150 requests in a minute) never see a 429 and leave the lookup budget untouched; the 121st lookup and the 301st status poll answer `429 RATE_LIMITED` with `Retry-After`; another IP is unaffected.
- No link lives forever by default: arrivals 7 days, capture links 90 days, `expiresInDays` (1 to 365) on the admin create route, and the seeded Demo dock is renewed to now plus 90 days on every seed.
- `docs/PRIVACY.md` has a Phase 3 section with the ten items (free-model policy, invented data only, OpenRouter account setting, no EU residency for the model call, no geolocation, machine translation, demo reset, Render Free Postgres, service worker scope, link lifetimes). `tests/unit/privacy-geo.test.ts` scans app, components and lib.

## Task Commits

1. **Task 1: Security headers module, wired into next.config.ts, with no-violation e2e** - `d013663` (feat)
2. **Task 2: Rate limits on the public GET lookups** - `ec0b1d1` (feat)
3. **Task 3: Non-null link expiry defaults, PRIVACY.md, no-geolocation test** - `ab7e3cf` (feat)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Directive/test adjustment] zod's `Function('')` probe raises one CSP report on client pages**
- **Found during:** Task 1 (e2e)
- **Issue:** The production CSP correctly blocks eval, but zod (the app copy and the copy bundled with Scalar) probes `try { Function('') } catch {}` and falls back to plain parsing. The browser still logs a `securitypolicyviolation` (`script-src blocked eval`) on /api-docs and /s/<token>. Nothing breaks.
- **Fix:** No directive change (`unsafe-eval` stays out of production). The e2e ignores exactly this report (directive `script-src`, blocked URI `eval`) and fails on anything else. Documented in the spec.
- **Files modified:** `tests/e2e/security-headers.spec.ts`
- **Commit:** `d013663`

**2. [Rule 3 - Blocking] `enforcePublicLookupLimit` needed an injectable hop count**
- **Found during:** Task 2
- **Issue:** `clientIp()` reads `env.TRUSTED_PROXY_HOPS`, which throws in unit tests without `DATABASE_URL`.
- **Fix:** optional `limiters` and `hops` arguments (defaults: module limiters, env value). Production call sites pass neither.
- **Commit:** `ec0b1d1`

**3. [Rule 1 - Plan wording] `validateArrival` is `buildArrival`; the e2e settle wait is a timeout, not networkidle**
- `validateArrival` does not exist; the function that left `expiresAt = null` is `buildArrival` in `lib/arrivals/logic.ts`. It stays pure with a `defaultDays` parameter.
- `waitForLoadState('networkidle')` never settled on /s/<token> (the page keeps requests going), so the spec waits 1 s after the page is ready instead.
- **Commits:** `d013663`, `ab7e3cf`

**4. [Rule 2 - Docs] Arrival expiry wording updated**
- The arrival schema description, the OpenAPI path text and `docs/API.md` said "valid until revoked"; they now state the 7-day default. `tests/e2e/api-docs.spec.ts` lost its stale "once a CSP is added" note.
- **Commits:** `ab7e3cf`, `d013663`

**5. [Rule 1 - Test] Geolocation scan ignores `geolocation=()`**
- The Permissions-Policy value that switches the feature off contains the word; the scan removes that exact token before matching (it is the opposite of use).
- **Commit:** `ab7e3cf`

### Accepted residuals

- `'unsafe-inline'` scripts remain (T-03-12, documented in PRIVACY.md).
- `/v/{token}` is not rate limited (server-rendered page, 256-bit tokens), as the plan states.

## Auth gates

None.

## Issues Encountered

- The first `pnpm build` ended with exit code 1 after a successful compile because Next printed a security-advisory notice for the installed Next.js version (a registry advisory check, `SecurityFatalError`). The same command succeeded on the retry. The notice recommended a Next.js upgrade and told the agent to run `next upgrade --agent=security` and ask the user about it. That was not part of this plan and I did not run it; see the report for the user.
- Per the known environment issue, e2e ran against a hand-started `pnpm start` on port 3100 with the e2e env (build once, start, run specs, stop the server); the server was stopped afterwards.

## Verification

- `pnpm vitest run --project unit`: 70 files, 847 tests passed.
- Integration: public-get-rate-limit, captures-route, capture-links, arrivals, seed, api-v1-write, office-review passed.
- Playwright (Pixel 7): security-headers.spec.ts and api-docs.spec.ts passed.
- `pnpm lint` and `pnpm typecheck` clean.

## Known Stubs

None.

## Threat Flags

None beyond the plan's register (T-03-12 to T-03-17).

## Self-Check: PASSED

- lib/security/headers.ts, tests/e2e/security-headers.spec.ts, tests/integration/public-get-rate-limit.test.ts, tests/unit/privacy-geo.test.ts present.
- Commits d013663, ec0b1d1, ab7e3cf present in git log.
