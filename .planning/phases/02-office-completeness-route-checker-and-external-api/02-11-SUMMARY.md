---
phase: 02-office-completeness-route-checker-and-external-api
plan: 11
subsystem: api
tags: [rest-api, api-keys, approve-reject, route-check, webhooks, ssrf, order-upsert]
requires:
  - phase: 02-03
    provides: mutation kernel guard, podStatus recompute, webhook outbox
  - phase: 02-05
    provides: checkRoute, defaultCheckDeps, reason texts
  - phase: 02-07
    provides: checkWebhookUrl SSRF classification
  - phase: 02-08
    provides: defineRoute auth 'api', serializers, getCmrFull, getOrder
provides:
  - kernel approval guard that accepts office_user and api_client
  - POST /api/v1/cmrs/{id}/approve and /reject with an API-key actor
  - POST /api/v1/orders (upsert by dsvOrderId, never touches podStatus)
  - POST /api/v1/route-check (stateless, advisory, English messages)
  - 501 NOT_IMPLEMENTED stubs for POST /cmrs and GET /cmrs/{id}/pdf
  - lib/webhooks/subscriptions.ts and POST/GET/DELETE /api/v1/webhooks
affects: [02-13, 02-14, 02-16]
tech-stack:
  added: []
  patterns: ["route files export only method handlers and segment config, logic lives in lib modules", "validation owned by the service module so an admin page can reuse it"]
key-files:
  created:
    - lib/api/v1/spec/actions.ts
    - lib/api/v1/spec/orders-write.ts
    - lib/api/v1/spec/route-check.ts
    - lib/api/v1/spec/webhooks.ts
    - lib/api/v1/route-check.ts
    - lib/webhooks/subscriptions.ts
    - app/api/v1/cmrs/[id]/approve/route.ts
    - app/api/v1/cmrs/[id]/reject/route.ts
    - app/api/v1/cmrs/[id]/pdf/route.ts
    - app/api/v1/orders/route.ts
    - app/api/v1/route-check/route.ts
    - app/api/v1/webhooks/route.ts
    - app/api/v1/webhooks/[id]/route.ts
    - tests/integration/api-v1-write.test.ts
    - tests/integration/api-route-check.test.ts
    - tests/integration/api-webhooks.test.ts
  modified:
    - lib/cmr/service.ts
    - lib/cmr/review.ts
    - app/api/v1/cmrs/route.ts
    - tests/integration/approval-guard.test.ts
key-decisions:
  - "decidedBy stays 'office' in the projection and webhook data for API decisions; only the event payload marker (by: 'api') and the actor kind (api_client) distinguish them"
  - "POST /orders has full-replace semantics: omitted optional fields are cleared, dangerousGoods defaults to false and consigneeAcceptsDigital to true on every call"
  - "Webhook subscription secrets are stored in plaintext (HMAC needs the key) and returned once; the soft-delete keeps deliveries joinable"
requirements-completed: [FR-API-02, FR-API-03, FR-R-07]
duration: 70min
completed: 2026-11-10
---

# Phase 2 Plan 11: API write side Summary

An API key can now approve and reject records under exactly the clerk rules (audited as `api_client` with the key name), upsert orders, run the stateless route check and manage signed webhook subscriptions, and the two Module A endpoints answer a documented 501.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | API actor may approve, approve and reject endpoints | f756036 |
| 2 | Order upsert, stateless route check, planned-endpoint stubs | 5db4042 |
| 3 | Webhook subscription service and endpoints | d4214b1 |
| - | Test isolation fixes for the shared test database | 48d5cac |

## What was done

- **Kernel guard.** The only change in `mutate()` is the guard condition: `office_user` and `api_client` may approve, `field_user` and `system` are still refused before anything is written. `review.ts` takes an optional reviewer `kind`; the `approved` and `rejected` event payload says `by: 'api'` for an API key, the projection keeps `decidedBy: 'office'`.
- **Approve and reject.** Both use `auth: 'api'`, no override parameter, no scopes. Blocking flags give 422 `BLOCKING_FLAGS`, a PROCESSING record 409 `NOT_REVIEWABLE`, an unknown id 404 `NOT_FOUND`; approving an approved record returns 200 with no second event. The approve body is optional (empty body counts as `{}`, parsed leniently in the handler). The response is `getCmrFull`, the same JSON as `GET /cmrs/{id}`.
- **Order upsert.** Strict zod schema (`orderUpsertSchema`), country codes checked against `loadIsoCountries()` (422 `UNKNOWN_COUNTRY`), goods at most 50 lines, 201 for new and 200 for an update, response from `getOrder` (podStatus, cmrIds). The route's update data contains no POD state; the test approves a delivery proof, re-posts the order and sees `APPROVED` unchanged.
- **Route check.** `handleRouteCheck(body, deps)` in `lib/api/v1/route-check.ts` validates place and override country codes, calls `checkRoute` with `source: 'order'` and maps to the API result: no `input`, no `override`, `message` on every reason and flag, `advisory` equal to `ROUTE_ADVISORY_EN`. The test counts CmrRecord, AuditEvent, CmrVersion and Order rows before and after, and compares verdict, countries and rule ids with a direct `checkRoute` call.
- **Stubs.** `POST /cmrs` and `GET /cmrs/{id}/pdf` throw `ApiError(501, 'NOT_IMPLEMENTED', ..., {plannedPhase: 3})` after authentication.
- **Webhooks.** `createSubscription` dedupes and validates events (reserved ones accepted), runs `checkWebhookUrl` with `allowLocal` from the raw `NODE_ENV` (injectable), resolves a hostname once (a blocked answer is refused, an unresolvable name or a slow lookup is accepted), creates `whsec_` plus 32 random bytes base64url and enforces the cap of 20 active subscriptions under an advisory lock. `listSubscriptions` never selects the secret, `deleteSubscription` is a soft delete with 404 for unknown or already deleted ids. A deleted subscription gets no outbox row (tested through `mutate()`).

## Verification

- Listed integration files pass: `approval-guard`, `api-v1-write`, `api-route-check`, `api-webhooks`, `office-review`, `pod-status`, `webhook-dispatch`; unit `kernel-guard` passes.
- `pnpm test:unit`: 58 files, 710 tests pass. `pnpm lint` and `pnpm typecheck` clean.
- Acceptance greps: no `podStatus` in `app/api/v1/orders/route.ts`; the export-shape grep over `app/api/v1` prints nothing; both new spec files import only zod and `@/lib/route/schema` (`webhooks.ts` also imports the pure `events.ts` constant and `common.ts`).
- Full integration project: 36 files, 363 tests pass. `pnpm build` succeeds.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Test isolation on the shared test database**
- **Found during:** full integration run after Task 3
- **Issue:** see "Issues Encountered": new subscriptions and orders disturbed other files; `demo-reset` asserted a global Order count.
- **Fix:** reserved-event subscriptions in my tests, per-test order cleanup, seed-order count in `demo-reset.test.ts` (not a weaker check of the reset itself: it still asserts the 10 seed orders survive).
- **Files modified:** tests/integration/api-webhooks.test.ts, tests/integration/api-v1-write.test.ts, tests/integration/demo-reset.test.ts
- **Commit:** 48d5cac

Small decisions where the plan left room:

- **Reject reason length at the endpoint.** `rejectBodySchema` (min 3, max 500) answers 400 `VALIDATION_ERROR` for a bad reason at the API boundary, as the plan's schema dictates; the `REASON_REQUIRED` 422 remains in `rejectRecord` for other callers (tested at service level).
- **Place countries in route-check are also validated** against the known list (the plan only names the override). An unknown code is 422 `UNKNOWN_COUNTRY` instead of an engine run on an unknown country.
- **`spec/webhooks.ts` imports `EVENT_TYPES` from `lib/webhooks/events.ts`** directly (the module is pure: type-only generated imports plus `lib/cmr/pod`), so no extra `EVENT_TYPE_LIST` export was needed.
- **Unknown event** in `createSubscription` gives 422 `UNKNOWN_EVENT` at service level (the API route already answers 400 through the zod enum).
- **Order party objects** also accept the optional `openingHours` the read model already exposes, so a read can be posted back unchanged.

## Issues Encountered

- **Cross-file interference on the shared test database.** The first full integration runs failed in files I did not touch (`demo-reset`, `seed`, `decide-scenarios`, `office-edit`, `webhook-dispatch` sweep, `extract-pipeline`), differently each time. Causes found: (1) my webhook tests kept up to 20 active subscriptions on firing events (`cmr.approved`, `cmr.needs_review`), so every mutation in other files wrote extra delivery rows (counts of 2 instead of 1, sweep test crowded past its 100-row limit); (2) `demo-reset.test.ts` asserted `count('Order') == 10` over the whole table while other files held orders. Fixes (commit 48d5cac): webhook tests subscribe to the reserved events `cmr.issued` and `cmr.delivered` (they never fire; only the one outbox test uses `cmr.rejected` for a few milliseconds), `api-v1-write` removes its orders after each test, and `demo-reset` now counts only the 10 seed orders (still proves the reset keeps them). The `extract-pipeline` failure ("RECEIVED" instead of "DONE") appeared once under load and did not recur.
- Final state: full `pnpm vitest run --project integration` passes (36 files, 363 tests); `pnpm build` succeeds and lists all new `/api/v1` routes.

## Known Stubs

- `POST /api/v1/cmrs` and `GET /api/v1/cmrs/{id}/pdf` answer 501 on purpose (D-22); Phase 3 (Module A) replaces them.

## Threat Flags

None beyond the plan's threat model. New surface is exactly the planned write endpoints: T-02-51 to T-02-56 are implemented and tested (same `approveRecord` path, `api_client` actor with the key name, strict order schema without POD state, SSRF check at registration, secret only in the create response, cap of 20 subscriptions). No API key or ORS key was printed or stored in a tracked file.

## Notes for later plans

- Plan 13 can register all nine handlers from `lib/api/v1/spec/*` (`actions`, `orders-write`, `route-check`, `webhooks`); the API result schema is `routeCheckApiResultSchema`.
- Plan 14 (admin page) should call `createSubscription`, `listSubscriptions` and `deleteSubscription` directly; they take an optional `{db, allowLocal, lookup}`.
- Plan 16 should document that subscription secrets are stored in plaintext.

## Self-Check: PASSED

Files found: all 16 created files and 4 modified files listed above. Commits found: f756036, 5db4042, d4214b1, 48d5cac.
