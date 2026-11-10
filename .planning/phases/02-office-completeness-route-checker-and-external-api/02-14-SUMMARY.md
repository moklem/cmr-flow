---
phase: 02-office-completeness-route-checker-and-external-api
plan: 14
subsystem: ui
tags: [admin, api-keys, webhooks, delivery-log, next-intl, office, e2e]
requires:
  - phase: 02-07
    provides: WebhookAttempt log, dispatchDelivery, MAX_ATTEMPTS
  - phase: 02-11
    provides: createSubscription, listSubscriptions, deleteSubscription
  - phase: 02-12
    provides: admin route style (office:admin plus csrf)
  - phase: 02-17
    provides: Sidebar with role prop, nav.integrations message
provides:
  - createApiKey, revokeApiKey, listApiKeys (lib/api/v1/key-admin.ts)
  - listDeliveries with every attempt (lib/webhooks/log.ts)
  - four admin-only routes under /api/internal/office (api-keys, api-keys/{id}/revoke, webhooks, webhooks/{id})
  - /admin/integrations page (API keys, webhooks, delivery log) with admin-only sidebar item
affects: [02-16]
tech-stack:
  added: []
  patterns: ["secret lives only in the create response and in a child component that unmounts on dialog close", "server formats dates and passes labels to client panels so time zones cannot cause hydration mismatches"]
key-files:
  created:
    - lib/api/v1/key-admin.ts
    - lib/webhooks/log.ts
    - app/api/internal/office/api-keys/route.ts
    - app/api/internal/office/api-keys/[id]/revoke/route.ts
    - app/api/internal/office/webhooks/route.ts
    - app/api/internal/office/webhooks/[id]/route.ts
    - app/(office)/admin/integrations/page.tsx
    - components/office/integrations/ApiKeysPanel.tsx
    - components/office/integrations/WebhooksPanel.tsx
    - components/office/integrations/DeliveryLog.tsx
    - components/office/integrations/SecretDialog.tsx
    - messages/en/admin.json
    - messages/de/admin.json
    - tests/integration/office-integrations.test.ts
    - tests/e2e/admin-integrations.spec.ts
  modified:
    - components/office/Sidebar.tsx
key-decisions:
  - "The page uses Promise.allSettled so a failing section shows a calm alert and the other two still render"
  - "The delivery log refreshes itself every 15 s (AutoRefresh) so a demo shows new deliveries and attempts without a manual reload"
  - "Message texts avoid angle brackets (next-intl treats them as rich-text tags), so the Bearer example reads YOUR_KEY"
requirements-completed: [FR-API-01, FR-API-03]
duration: 75min
completed: 2026-11-10
---

# Phase 2 Plan 14: Integrations admin page Summary

Admins can create and revoke API keys (plaintext shown once, only sha256 and an 8 character prefix stored), add and delete signed webhook subscriptions (SSRF refusal reason shown, secret shown once) and watch every delivery and every attempt on one admin-only page.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Key admin service, delivery-log query and the admin-only routes | bae5c3a |
| 2 | Integrations page, components, navigation, messages and the e2e spec | 2f7f52a |

## What was done

- **Key admin.** `createApiKey` validates a trimmed name of 1 to 60 characters, takes an advisory lock and refuses the 21st active key with 422 `LIMIT_REACHED`; `revokeApiKey` is an idempotent `updateMany` on `revokedAt IS NULL` (404 for an unknown id); `listApiKeys` never selects the hash. The two info log lines carry `{id, name}` only. `requireApiKey` already refuses revoked keys, so revocation is immediate (tested through a `defineRoute({auth: 'api'})` route).
- **Delivery log.** `listDeliveries` is two queries (deliveries with attempts and subscription URL, then one batched `cmrRecord.findMany` for publicIds). Status is derived (`delivered`, `failed`, `pending`); the target is host plus path only, so a query string with a token never reaches the page.
- **Routes.** All four use `auth: 'office:admin'` and `csrf: true`; webhook creation reuses `webhookCreateSchema` and `createSubscription`, so URL_NOT_ALLOWED surfaces as 422 with the reason. The integration test asserts 403 for a clerk, 401 without session and 403 `CSRF_ORIGIN` for a wrong Origin on all four, with no row changed.
- **Page.** `requireOfficePage('admin')`, three sections with `data-testid` `api-keys`, `webhooks`, `delivery-log`. `SecretDialog` is a native `<dialog>` whose body component unmounts on close, so the secret is gone from component state and DOM. Revoke and Delete are two-step controls. Delivery rows show a status chip (icon plus text), "attempt n of 7" with the next attempt time, the last error and a `<details>` with the attempt table (number, time, HTTP status or "no response", duration, error).
- **Navigation and messages.** Admin-only Integrations item (`Webhook` icon) in the Sidebar `ITEMS` array, filtered by `role`. `messages/{en,de}/admin.json` have identical key sets (88 keys each).

## Verification

- `pnpm vitest run --project integration tests/integration/office-integrations.test.ts tests/integration/api-auth.test.ts tests/integration/api-webhooks.test.ts`: 3 files pass (office-integrations: 10 tests).
- `pnpm lint`, `pnpm typecheck` clean; `pnpm build` succeeds and lists the four new routes and `/admin/integrations`.
- `pnpm exec playwright test tests/e2e/admin-integrations.spec.ts --project="Pixel 7"`: 2 passed (clerk redirected to /inbox, no sidebar item, routes 403/401; admin creates "e2e key", plaintext gone after reload but prefix row present, key works against `GET /api/v1/orders/DSV-RD-2026-100001` with 200 and gives 401 after revoke, `https://127.0.0.1/hook` refused with the reason, `https://hooks.example.invalid/cmr` accepted with a `whsec_` secret shown once, a captured record produces a `cmr.captured` delivery row with status Pending retry, "attempt 1 of 7" and a first attempt with an error and no response, webhook deleted).
- Regression for the sidebar change: `capture-sheet.spec.ts` (3) and `office-review.spec.ts` (6 of 6 after re-run).
- Acceptance greps: each of the four route files contains `auth: 'office:admin'` and `csrf: true`; `lib/api/v1/key-admin.ts` has two `log.` calls, both with `{id, name}`.

## Deviations from Plan

None in scope. Small notes:

- **Test fix (my own tests).** The integration test first used `https://127.0.0.1/hook` for the refusal case; under `NODE_ENV=test` loopback is allowed on purpose, so it uses `https://10.0.0.5/hook` there (production-mode loopback refusal is covered by the e2e spec). The e2e spec first matched both secret dialogs (one per panel) and now scopes the dialog by section.
- **Flake, not a regression.** `office-review.spec.ts` "a clean signed POD waits for a clerk" failed once in the regression run (inbox row `no-flags-hint` not visible) and passed on re-run.

## Issues Encountered

- A heredoc with several files in one Bash call failed on quoting and wrote nothing; the files were then created with the Write tool. No side effects.
- `pnpm exec playwright test` rebuilds the app each time (about 2 to 3 minutes), so e2e runs are slow.

## Known Stubs

None. The two reserved events (`cmr.issued`, `cmr.delivered`) are selectable and marked "reserved, not sent yet" on purpose (D-11).

## Threat Flags

None beyond the plan's threat model. T-02-69 (page, routes, nav, tests), T-02-70 (plaintext only in the create response and dialog, list and DB tested), T-02-71 (createSubscription runs the SSRF check, the UI shows the reason), T-02-72 (Origin check on all four routes) and T-02-73 (host and path only in the log) are implemented and tested. T-02-74 accepted: key creation and revocation are not in the hash chain, only `createdAt`, `revokedAt`, `lastUsedAt` and an info log line.

## Notes for later plans

- Plan 16 should document that webhook subscription secrets are stored in plaintext (HMAC needs the key) and that API keys are shown once and stored as sha256.
- No new route under `app/api/v1` was added, so `lib/api/v1/spec/paths.ts` is unchanged.

## Self-Check: PASSED

Files found: all 15 created files and the modified Sidebar. Commits found: bae5c3a, 2f7f52a.
