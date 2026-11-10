---
phase: 02-office-completeness-route-checker-and-external-api
plan: 12
subsystem: api
tags: [capture-links, qr, revoke, admin, office, seed]
requires:
  - phase: 02-01
    provides: CaptureLink.revokedAt column
  - phase: 02-08
    provides: defineRoute auth modes and the office route style
provides:
  - lib/office/capture-links.ts (isCaptureLinkUsable, createCaptureLink, revokeCaptureLink, listCaptureLinks, captureUrl)
  - admin-only POST create and revoke routes for capture links
  - capture upload and link lookup that refuse revoked links with the unknown-link 404
  - seed that makes the Demo dock usable again
affects: [02-17]
tech-stack:
  added: []
  patterns: ["one usability predicate shared by every endpoint that accepts a capture token, so revoked, expired and unknown links are indistinguishable"]
key-files:
  created:
    - lib/office/capture-links.ts
    - app/api/internal/office/capture-links/route.ts
    - app/api/internal/office/capture-links/[token]/revoke/route.ts
    - tests/unit/office/capture-links.test.ts
    - tests/integration/capture-links.test.ts
  modified:
    - app/api/internal/captures/route.ts
    - app/api/internal/capture-links/[token]/route.ts
    - prisma/seed.ts
key-decisions:
  - "Revoke is an idempotent updateMany on revokedAt IS NULL followed by a re-read; the row is never deleted, so CmrRecord.captureLinkToken stays joinable to the label"
  - "The integration test that runs the seed removes what it added (Demo dock, seed orders, demo key) when they did not exist before, because seed.test.ts asserts a fresh seed"
requirements-completed: [FR-O-05]
duration: 40min
completed: 2026-11-10
---

# Phase 2 Plan 12: Capture-link service, admin routes and revoke-aware capture endpoints Summary

Admins can create and revoke capture links (one reusable link per physical location, with a label) and a revoked link now stops working on both capture endpoints with the same 404 CAPTURE_LINK_INVALID as an unknown or expired one.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Capture-link service, admin routes and revoke-aware capture endpoints | a02ab92 |

## What was done

- **Service.** `isCaptureLinkUsable(link, now)` is false for a revoked link or an expiry at or before now. `createCaptureLink` uses `newToken()` (32 bytes, base64url) and returns the URL built from `APP_BASE_URL + '/s/' + token`. `revokeCaptureLink` sets `revokedAt` once (second call keeps the first timestamp) and answers 404 NOT_FOUND for an unknown token. `listCaptureLinks` returns each link with its capture count (`groupBy` on `CmrRecord.captureLinkToken`) and a derived state `active | revoked | expired`, ready for the page in plan 17.
- **Routes.** `POST /api/internal/office/capture-links` (201, label trimmed 1 to 80, optional orderHint up to 80) and `POST .../{token}/revoke`, both `auth: 'office:admin'`, `csrf: true`, `no-store`. A clerk gets 403 FORBIDDEN, no session 401, a wrong Origin 403 CSRF_ORIGIN, an empty label 400.
- **Capture endpoints.** `POST /api/internal/captures` and `GET /api/internal/capture-links/{token}` select `revokedAt` and use `!link || !isCaptureLinkUsable(link)`. The upload still refuses before the body is read (tested with a streamed body that is never pulled).
- **Seed.** A Demo dock link that is revoked or expired is updated to `revokedAt = null, expiresAt = null`; no duplicate is created and the token is unchanged, so printed QR codes stay valid.

## Verification

- `pnpm vitest run --project unit tests/unit/office/capture-links.test.ts`: 5 passed.
- `capture-links`, `captures-route`, `demo-reset` and `seed` integration files together: 51 passed.
- `pnpm typecheck`, `pnpm lint` clean; `pnpm build` succeeds and lists both new routes.
- Acceptance greps: `isCaptureLinkUsable` is used by both capture endpoints; both admin routes contain `auth: 'office:admin'` and `csrf: true`; the integration test asserts clerk 403 on create and revoke, both endpoints refusing a revoked link, and the row still existing.
- Full `pnpm vitest run --project integration` (last clean-environment run): 36 of 37 files and 370 of 372 tests pass. The 2 failures are in `seed.test.ts` and not caused by this plan (see Issues Encountered).

## Deviations from Plan

None in the implementation. One test-isolation adjustment (Rule 3, test only): my integration test runs the real seed to prove the Demo dock is un-revoked, and `seed.test.ts` asserts `captureLink.created === true` on its first run, so the test removes the Demo dock link, seed orders (only those without records) and demo key in `afterAll` when they did not exist before it ran.

## Issues Encountered

- **Pre-existing cross-file pollution, not fixed (out of scope).** In a full integration run `seed.test.ts` failed twice ("expected 13 to be 10" orders; order list contains `RC-4a5b5d2f-1`, `RC-...-2`, `RC-...-adr`). Those orders are created by `tests/integration/route-check.test.ts` (plan 02-0x) and are never removed, and the vitest file order varies, so `seed.test.ts` fails whenever it runs after that file. `seed.test.ts` passes alone and together with `capture-links`, `captures-route` and `demo-reset`. Suggested fix: delete the `RC-` orders in the `afterAll` of `route-check.test.ts`.
- Two earlier full runs were disturbed by Postgres entering recovery mode ("the database system is in recovery mode") while another test process was still running; I did not start further runs in parallel after that.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model: T-02-58 (admin-only, tested 403), T-02-59 (revoke without delete, one predicate, identical 404, 256-bit tokens), T-02-61 (Origin check) are implemented and tested; T-02-63 is accepted. No API key or ORS key was printed or stored in a tracked file.

## Notes for later plans

- Plan 17 can call `listCaptureLinks()` for the admin table and `captureUrl(token)` for the QR; clerks may view and print, only admins call the create and revoke routes (D-20).

## Self-Check: PASSED

Files found: lib/office/capture-links.ts, both admin route files, tests/unit/office/capture-links.test.ts, tests/integration/capture-links.test.ts. Commit found: a02ab92.
