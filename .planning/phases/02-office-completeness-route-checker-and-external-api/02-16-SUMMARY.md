---
phase: 02-office-completeness-route-checker-and-external-api
plan: 16
subsystem: docs-and-e2e
tags: [docs, api, webhooks, e2e, smoke, privacy, deploy]
requires:
  - phase: 02-04
    provides: inbox KPI strip
  - phase: 02-07
    provides: webhook dispatcher, signature, retry schedule
  - phase: 02-10
    provides: recorded route fixtures
  - phase: 02-11
    provides: API write side
  - phase: 02-12
    provides: capture links
  - phase: 02-13
    provides: OpenAPI document and /api-docs
  - phase: 02-14
    provides: Integrations admin page
  - phase: 02-15
    provides: route check tab
  - phase: 02-17
    provides: capture QR page and A4 sheet
provides:
  - docs/API.md integrator guide with a runnable webhook verification example
  - Phase 2 notes in DEPLOY, PRIVACY and PROGRESS
  - smoke script checks for openapi.json and the demo key
  - tests/e2e/api-v1.spec.ts (end-to-end API contract with a seeded demo key)
  - a clean full gate (lint, typecheck, unit and integration, e2e, build)
affects: []
tech-stack:
  added: []
  patterns: ["e2e specs reject the records they create so the shared database stays clean for order-dependent specs"]
key-files:
  created:
    - docs/API.md
    - tests/e2e/api-v1.spec.ts
  modified:
    - docs/DEPLOY.md
    - docs/PRIVACY.md
    - docs/PROGRESS.md
    - scripts/smoke-deploy.ts
    - .env.example
    - tests/e2e/global-setup.ts
    - tests/e2e/office-users.ts
    - tests/e2e/helpers/force-review.ts
    - tests/e2e/admin-integrations.spec.ts
    - tests/e2e/capture-sheet.spec.ts
    - tests/e2e/route-tab.spec.ts
    - tests/e2e/scan-pod-clean.spec.ts
    - tests/integration/demo-reset.test.ts
key-decisions:
  - "An API reject with a missing or too short reason is a 400 VALIDATION_ERROR (the zod body schema runs first); REASON_REQUIRED stays for the office paths. The e2e spec asserts 400 and docs/API.md says so."
  - "The e2e API spec creates fresh orders with deliberately different invented parties, so they never compete with the seeded orders in the matcher"
requirements-completed: [FR-API-01, FR-API-02, FR-API-03, FR-API-04, FR-R-06, FR-R-07]
status: complete (visual check approved by the user after fixes, see below)
completed: 2026-11-10
---

# Phase 2 Plan 16: Integrator docs, API e2e spec and full gate Summary

The integrator guide `docs/API.md`, the Phase 2 deployment and privacy notes, a smoke script that checks the OpenAPI document and the demo key, and an end-to-end API contract spec (seeded demo key, production build) are in, and the full gate is green. Status: **complete**. The user approved the visual check on 2026-11-17; their feedback led to an optional transit-override reason, a clearer disabled Save button and the new arrival QR workflow (quick task 261110-q7a).

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Integrator guide, deployment and privacy notes, progress note, smoke script | b8e5e49 (plus 2f3250f for one accuracy fix in API.md) |
| 2 | End-to-end API spec with a seeded demo key | e2a2a39 |
| 2 (fixes found by the full gate) | Shared-database hygiene in the e2e suite and one integration test | c2a672a, 0c358ea |
| 3 | Full gate and visual check | gate green (below); visual check pending, see "Visual check for the user" |

## What was done

- **docs/API.md** (new): overview and base URL, Bearer auth (keys shown once, sha256 only, 120 requests per minute, 429 with Retry-After), the error shape and all 13 codes, the 16-row endpoint table with live and planned status, the `GET /cmrs` changes feed (cursor, `since`, small overlap, dedupe on `id`, `dsvOrderId` filter), orders and `podStatus` (why pickup approval never sets APPROVED), the stateless route check (advisory, ORS key optional, fixtures, countries_only fallback), webhooks (event list with the two reserved events, payload, headers, a complete Node.js verification example with `timingSafeEqual` and a 300 s tolerance, 7 attempts on 60/120/240/480/960/1920 s, at-least-once, dedupe on `id`, order by `headSeq`, latest decision wins, 2xx within 10 s, no redirects, public https only), what leaves the system, and the secrets section (webhook secrets are stored in plaintext, API keys as sha256). Legal wording of the project; no forbidden phrase (`grep` over `docs` outside SPEC finds nothing).
- **docs/DEPLOY.md** section 9 and smoke section: `ORS_API_KEY` (Render dashboard), `SEED_API_KEY`, `EU_TRANSIT_OK`, `RULES_STALE_DAYS`, committed `fixtures/routes` used when the key is absent or ORS fails, public https request catcher as hosted webhook target, retries and sweep only while the free instance is awake, migration at start and the `podStatus` backfill, re-verify the e-CMR party list before the demo.
- **docs/PRIVACY.md**: Phase 2 section (place addresses go to OpenRouteService, key hashing, payload allow-lists, guarded webhook URLs, revocable capture links).
- **docs/PROGRESS.md**: Phase 2 heading with 17 checked plan lines (02-01 to 02-17), decisions D-01 to D-22 in one list, open items.
- **scripts/smoke-deploy.ts**: new step `openapi.json` (200 and `openapi` starts with 3.1) and, when `SMOKE_API_KEY` is set, `API read with key` (200) and `API without key` (401 with the standard error shape). `.env.example` has `SMOKE_API_KEY=`.
- **tests/e2e/api-v1.spec.ts** (5 tests, Pixel 7, `request` fixture only): auth and order read (200, 404 `ORDER_NOT_FOUND`, 401 with `WWW-Authenticate`); a fresh order (created 201, repeated 200) with two records in review appears in the `NEEDS_REVIEW` feed filtered by `dsvOrderId`, paging with `limit=1` returns different items, the record JSON has exactly the allow-listed top-level keys, `verify` is valid; approve (blocking flag 422 `BLOCKING_FLAGS`, a clean delivery proof turns order A's `podStatus` from NONE or CAPTURED to APPROVED, an approved pickup leaves order B's `podStatus` unchanged); reject (400 for no or short reason, then 200); route check BE to DE on 2026-11-10 is PRINT_REQUIRED with `advisory` and an R1 reason with a message, override `ZZ` is 422 `UNKNOWN_COUNTRY`; `POST /cmrs` and `GET /cmrs/{id}/pdf` are 501 `NOT_IMPLEMENTED`; `https://127.0.0.1/x` webhook is 422 `URL_NOT_ALLOWED`. Support: `E2E_API_KEY` in `office-users.ts`, `SEED_API_KEY` passed to the seed in `global-setup.ts`, `createRecordInReview(..., opts.moment)` default `delivery_pod`, same value in the multipart field and in `attestation.moment`.

## Full gate (run on the final tree, outputs from the real runs)

| Command | Result |
|---------|--------|
| `pnpm lint` | exit 0 |
| `pnpm typecheck` | exit 0 |
| `pnpm test` (unit and integration) | exit 0, 102 files, 1129 tests passed (run twice in a row, identical) |
| `pnpm test:e2e` | exit 0, 59 passed (5.3 min), includes the 5 new api-v1 tests |
| `pnpm build` | exit 0 |

The e2e run and the build ran on the tree of commit c2a672a; the last change after them (0c358ea) touches only `tests/integration/demo-reset.test.ts`, and lint, typecheck and `pnpm test` were re-run after it.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The plan's "reject without a reason is 422 REASON_REQUIRED" does not match the API**
- **Found during:** Task 2
- **Issue:** `POST /api/v1/cmrs/{id}/reject` validates the body with `rejectBodySchema` (min 3 characters) first, so a missing or short reason is `400 VALIDATION_ERROR` (as decided in plan 02-11). `REASON_REQUIRED` is only raised on the office paths.
- **Fix:** The e2e spec asserts 400 `VALIDATION_ERROR` and that nothing was written; `docs/API.md` states the real behaviour.
- **Commit:** e2a2a39, 2f3250f

**2. [Rule 3 - Blocking] Full e2e suite failed because of cross-spec pollution of the shared database (introduced by Phase 2 specs, found by the first full run)**
- **Found during:** Task 3 (first full gate)
- **Issue:** `admin-integrations`, `capture-sheet` and `route-tab` (plans 14, 17, 15) each left a non-rejected clean `pod-clean-100002` record, so every later clean POD for order 100002 became `DUPLICATE_SUSPECTED` (office-review, scan-pod-clean). My first draft of the new spec also cloned order 100002 for its fresh orders, which changed the matcher suggestion that `office-edit-verify` expects.
- **Fix:** the three specs reject their record at the end; the new spec uses distinct invented orders and rejects every record it creates. `scan-pod-clean` cleanup now deletes `WebhookAttempt` rows before the delivery rows (the foreign key is from Phase 2 plan 07); its body already passed.
- **Commit:** c2a672a

**3. [Rule 3 - Blocking] Order-dependent integration test pollution (pre-existing, plan 02-01 and earlier)**
- **Found during:** Task 3 (one full `pnpm test` failed three tests, later runs passed; the order of files changes between runs)
- **Issue:** `demo-reset.test.ts` left an active `cmr.approved` webhook subscription (decide-scenarios then counted 2 deliveries instead of 1) and a Demo dock link (seed.test then saw `created: false`).
- **Fix:** the test removes the subscription and the seed rows it added when they did not exist before it ran (same pattern as capture-links.test). No assertion was weakened.
- **Commit:** 0c358ea

## Flakes seen and not fixed (investigated, not regressions of this plan)

- `extract-pipeline.test.ts` "a started worker reads an uploaded record without any manual call" once ended in `RECEIVED` under full-suite load (first gate); passes alone and in every later full run.
- `route-tab.spec.ts` failed twice in two combined runs and once alone-with-another-spec, and passed alone and in the final full run. The server log of one failure showed Prisma `P2028` "Unable to start a transaction in the given time" on `cmrRecord.findUnique` (the record page showed "A server error occurred"). It is a transient pool or lock wait in the Phase 2 route code under the Playwright start sequence (the web server starts before the global setup resets the schema), not reproduced alone. Worth a look in Phase 4 hardening (pool size 10 in `lib/db.ts`, `maxWait` of interactive transactions).
- `scan-pod-unsigned.spec.ts` once failed at the client-side photo check (`photo-check` not visible within 15 s); passes alone and in the final full run.
- Cold first render of `/cmr/[id]` can take several seconds on this machine, which is what tripped `scan-pod-clean` at its 5 s expectation in one run; with a warm server it passes.

## Known Stubs

None. `POST /cmrs` and `GET /cmrs/{id}/pdf` answer 501 on purpose (D-22) and are documented as planned.

## Threat Flags

None beyond the plan's threat model. T-02-80: only the test-only `E2E_API_KEY` (prefix `cmr_e2e_`, exists only in the throwaway e2e database) and placeholders are in tracked files; the ORS key was never printed or written anywhere (Playwright pins it empty). T-02-81: API.md shows complete verification with `timingSafeEqual`, 300 s tolerance and dedupe on `id`. T-02-82: PRIVACY.md states that place addresses go to OpenRouteService. T-02-83: forbidden-phrase grep over `docs` is clean outside SPEC.md and `tests/unit/legal-labels.test.ts` passes. T-02-84 accepted and documented in DEPLOY.md.

## Visual check for the user (Task 3, NOT approved by the executor)

Throwaway demo values (nothing real is printed here):

- **Office logins:** the users in your local `.env` `BACKOFFICE_USERS` (format `name:password:role`; `.env.example` shows `clerk:change-me:clerk,admin:change-me:admin`). Use an admin for steps 1 to 5 and a clerk for step 6.
- **Demo API key:** `SEED_API_KEY` is not set in `.env`. If your local database already has the `demo` key its plaintext is not recoverable. Put a throwaway value such as `SEED_API_KEY=cmr_<32 or more random characters>` into `.env` and run `pnpm db:seed`; the seed then updates the `demo` key to that value (or creates it and prints "created from SEED_API_KEY"). On a database without a `demo` key and without `SEED_API_KEY`, `pnpm db:seed` prints a generated key once.
- **Webhook target:** a public https request catcher (for example a fresh webhook.site URL); in development `http://localhost:<port>` also works.

Steps (from the plan):

1. Start the app (`pnpm db:up`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`) and log in as an admin. Open `/inbox`: the KPI strip shows records today, median minutes and open reviews with flag chips; each row has a route chip; leave the page open 30 s and a new capture appears without reloading.
2. Open a record with an order, tab "Route check": verdict banner, reasons with a source link, country chips, "Advisory, not legal advice" and the rules date. Add transit BA with a reason, save: verdict turns "A paper CMR is needed"; Reset returns it. Check the Audit tab lists both events.
3. Open `/capture-links`, "Open sheet" for the Demo dock and use the browser print preview (Ctrl+P): exactly one A4 page, no sidebar, one large QR code, four language blocks (English, Deutsch, Nederlands, Polski). Scan the QR code with a phone: the capture page opens.
4. Open `/api-docs`: endpoints and webhooks are listed; authorize with the demo key (`SEED_API_KEY`) and try `GET /orders/DSV-RD-2026-100001`.
5. Open `/admin/integrations` as admin: create a key (shown once), add a webhook to a public request catcher, capture a record and watch the delivery log fill; compare the `X-CMR-Signature` header at the catcher with the verification example in `docs/API.md`.
6. Log in as a clerk: no Integrations item, and `/admin/integrations` redirects to `/inbox`.

Resume signal: "approved", or describe what looks wrong.

## Self-Check: PASSED

Files found: docs/API.md, tests/e2e/api-v1.spec.ts, and the modified docs, scripts, e2e and integration files listed above. Commits found: b8e5e49, e2a2a39, 2f3250f, c2a672a, 0c358ea. `.planning/STATE.md` and `.planning/ROADMAP.md` were not edited.
