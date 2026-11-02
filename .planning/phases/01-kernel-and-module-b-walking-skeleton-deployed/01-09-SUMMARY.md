---
phase: 01-kernel-and-module-b-walking-skeleton-deployed
plan: 09
subsystem: back-office
tags: [auth, jose, session, csrf, inbox, review, approve-reject, next-intl, playwright]

requires:
  - phase: 01-03
    provides: defineRoute, ApiError, storage.get, Chip/Button/ZoomViewer components
  - phase: 01-04
    provides: mutate() kernel, MutationPlan, ActorInput
  - phase: 01-05
    provides: scrypt verifyPassword, OfficeUser seed, FLAG_SEVERITY
  - phase: 01-07
    provides: mock extraction pipeline and rejectReason in the driver status endpoint
provides:
  - Signed office session (HS256 JWT cookie), DAL (requireOfficePage / requireOfficeUser), login throttle, login and logout routes
  - defineRoute auth ('office' | 'office:admin') and csrf Origin check
  - Review inbox with filters and flag/status chips
  - Record page with page images, Approve and Reject (kernel events by an office actor, sticky decision, stored reject reason)
  - Office-authenticated file route
affects: [01-08, 01-10, 01-11, 01-12]

tech-stack:
  added: []
  patterns:
    - "Auth without proxy.ts: pages call requireOfficePage, handlers go through defineRoute auth; guard.ts reads the Cookie header so handlers are testable without a Next request scope"
    - "Set-Cookie built by hand (session.ts) instead of next/headers in handlers"
    - "Layout shows the sidebar only when a session exists, so the login page shares the route group"
    - "Inbox filters parse per field with zod .catch, so a mangled URL never breaks the page"

key-files:
  created:
    - lib/auth/session.ts
    - lib/auth/guard.ts
    - lib/auth/dal.ts
    - lib/auth/csrf.ts
    - lib/auth/login-throttle.ts
    - lib/office/inbox-query.ts
    - lib/cmr/review.ts
    - "app/api/internal/office/login/route.ts"
    - "app/api/internal/office/logout/route.ts"
    - "app/api/internal/office/cmrs/[id]/approve/route.ts"
    - "app/api/internal/office/cmrs/[id]/reject/route.ts"
    - "app/api/internal/office/files/[fileId]/route.ts"
    - "app/(office)/layout.tsx"
    - "app/(office)/login/page.tsx"
    - "app/(office)/login/LoginForm.tsx"
    - "app/(office)/inbox/page.tsx"
    - "app/(office)/cmr/[id]/page.tsx"
    - components/office/Sidebar.tsx
    - components/office/LogoutButton.tsx
    - components/office/InboxFilters.tsx
    - components/office/InboxTable.tsx
    - components/office/StatusChip.tsx
    - components/office/FlagChip.tsx
    - components/office/RecordHeader.tsx
    - components/office/RejectDialog.tsx
    - components/office/PageImages.tsx
    - messages/en/office.json
    - messages/de/office.json
    - messages/en/flags.json
    - messages/de/flags.json
    - tests/unit/auth/session.test.ts
    - tests/integration/inbox-query.test.ts
    - tests/integration/office-review.test.ts
    - tests/e2e/office-review.spec.ts
    - tests/e2e/office-users.ts
    - tests/e2e/helpers/force-review.ts
  modified:
    - lib/api/define-route.ts
    - tests/e2e/global-setup.ts
    - docs/PROGRESS.md

key-decisions:
  - "Session is a stateless HS256 JWT (8 h) in an httpOnly, sameSite=lax cookie, secure in production; a deleted user keeps access until expiry (accepted for the prototype)"
  - "CSRF: unsafe methods require an Origin equal to the APP_BASE_URL origin; a missing Origin is refused"
  - "Approve is blocked (422) by any block-severity code in flagCodes; approve->reject->approve is allowed and each is a new event; repeats are no-ops"
  - "No `fields` message namespace added: the record page only shows three projection values; 01-10 owns the field labels"
  - "Plan 01-09 e2e does not write to the database: records come from the capture API with a mock scenario and the real pipeline moves them to NEEDS_REVIEW"

patterns-established:
  - "defineRoute({ auth: 'office', csrf: true, params, body }, ({ user }) => ...) for every office mutation"
  - "Office decisions only through lib/cmr/review.ts -> mutate()"

requirements-completed: [FR-O-01, FR-O-02, FR-O-03, FR-X-06]

duration: ~50 min
completed: 2026-11-02
---

# Phase 1 Plan 09: Back-office login, review inbox and approve/reject Summary

**Signed-cookie office login (no proxy.ts), a filterable Needs-review inbox, and a record page where a clerk views the page images and approves or rejects through the hash-chained kernel; the reject reason is stored for the driver.**

## Performance

- **Tasks:** 3 of 3
- **Files:** 36 created, 3 modified

## Accomplishments

- Login with the seeded `BACKOFFICE_USERS` accounts: scrypt verify, identical 401 for unknown user and wrong password (unknown users still pay one scrypt run), 5 failures per 10 min per IP then 429, jose HS256 session cookie.
- `defineRoute` gained `auth: 'office' | 'office:admin'` (the user is passed to the handler) and `csrf: true`. Existing call sites are unchanged.
- Inbox at `/inbox`: default Needs review; status, flag, origin, moment, date range and text filters via URL params; projection-only `select`; flag and status chips (icon + text); "Load more".
- Record page at `/cmr/[id]`: left column with page images (view-only zoom and rotate), right column with key projections and flag details; Approve disabled with the helper text while a block flag is open; Reject through a native `<dialog>` that requires a reason.
- `lib/cmr/review.ts`: `approveRecord` and `rejectRecord` run through `mutate()`; office actor labelled by username in `ActorProfile` (the chain holds only the pseudonymous ref); `decidedBy: 'office'` makes the decision sticky for 01-08's `decideInTx`; `cmr.approved` / `cmr.rejected` webhook outbox rows are written atomically.

## Task Commits

1. **Task 1: Office session auth, DAL, login and logout** - `80e9980`
2. **Task 2: Review inbox with filters and flag chips** - `f861aaf`
3. **Task 3: Record page, approve and reject through the kernel** - `18405a5`

## Verification

- `pnpm lint` and `pnpm typecheck`: clean.
- `pnpm test` (unit + integration): 37 files, 325 tests pass (284 before; +14 session/throttle/CSRF unit, +8 inbox, +17 office-review integration, plus the existing suites).
- `pnpm test:e2e`: 15 specs pass (10 earlier + 5 new office-review specs), run against `next build && next start` on port 3100.
- No `proxy.ts` or `middleware.ts` exists.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Handler auth split into `lib/auth/guard.ts`**
- **Found during:** Task 1
- **Issue:** `lib/auth/dal.ts` imports `next/headers` and `next/navigation`; `defineRoute` and the integration tests that call route handlers directly must not depend on a Next request scope.
- **Fix:** `requireOfficeUser` lives in `guard.ts` (reads the `Cookie` header of the `Request`) and is re-exported from `dal.ts`; `Set-Cookie` is serialized by hand in `session.ts`.
- **Commit:** `80e9980`

**2. [Rule 1 - Bug] react-hooks lint error in InboxFilters (setState in effect)**
- **Fix:** Removed the sync effect; the page keys the component by the search text so the box resets with the URL.
- **Commit:** `f861aaf`

**3. [Rule 1 - Bug] office-review integration test left an OfficeUser behind, breaking seed.test counts**
- **Fix:** `afterAll` deletes the user.
- **Commit:** `18405a5`

### Plan adjustments (not bugs)

- Sidebar visibility is decided in `app/(office)/layout.tsx` by the session instead of a nested `(app)` route group; URLs and the file list stay as planned.
- The e2e helper `force-review.ts` does not call `mutate`. Extraction (01-07) is available, so it creates records through the capture API with a mock scenario and polls the database read-only until the real pipeline reports NEEDS_REVIEW. This keeps the spec valid after 01-08 changes review decisions, as long as the two scenarios used (`pod-unsigned-100004`, `pod-reservations-100008`) still end in review.
- `tests/e2e/office-users.ts` and a `global-setup.ts` change seed fixed e2e accounts through `BACKOFFICE_USERS` so the spec does not depend on the local `.env`.
- Extra files not in the plan: `lib/auth/guard.ts`, `lib/auth/csrf.ts`, `components/office/LogoutButton.tsx`.

## Known Limitations / Not Verified

- Sessions are stateless: removing an office user does not end an existing session before the 8 h expiry.
- The login throttle is in memory (one Render instance only). It also keys on the first `x-forwarded-for` hop, which is only trustworthy behind Render's proxy.
- `APP_BASE_URL` must equal the public origin in production, otherwise every office POST (including login) fails the Origin check.
- The Secure cookie flag is tied to `NODE_ENV=production` and was observed working on `http://localhost` in Playwright Chromium; other browsers on plain http were not tried.
- DE copy is machine-assisted and not reviewed by a native speaker. No Lighthouse or axe accessibility run was done. The record page was only checked at 1280 x 800.
- Order matching, the full field grid, versions, audit tab and edits are not part of this plan (01-08, 01-10). Until 01-08 lands, every extracted record is NEEDS_REVIEW with no flags, so the "blocked by red flag" path is covered by the integration test (flags set through `mutate`) but not yet by the e2e.
- The driver-facing rejection message (status page UI) is not built here; only the stored `rejectReason` and the API output are verified.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model. Mitigations implemented: T-01-45 (scrypt, generic error, throttle), T-01-46 (HS256 pinned, 8 h, httpOnly/secure/lax), T-01-47 (guards in layout-independent page and handler checks, 401 tests), T-01-48 (Origin check, 403 test), T-01-49 (office file route needs a session), T-01-50 (hash-chained events with office actorRef, reason required), T-01-51 (no dangerouslySetInnerHTML, length limits).

## Self-Check: PASSED
