---
phase: 02-office-completeness-route-checker-and-external-api
plan: 07
subsystem: webhooks
tags: [webhooks, hmac, ssrf, pg-boss, retry, outbox, dispatcher]
requires:
  - phase: 02-01
    provides: WebhookDelivery, WebhookAttempt and WebhookSubscription columns
  - phase: 02-03
    provides: enriched outbox rows (body, nextAttemptAt) and the post-commit enqueue of attempt 1
provides:
  - signWebhook and verifyWebhook (HMAC-SHA256 over t.body, 300 s tolerance)
  - RETRY_SCHEDULE_S, MAX_ATTEMPTS, nextDelayS
  - isBlockedIp, checkWebhookUrl, makeSafeLookup (SSRF guard)
  - sendWebhook (never throws, socket-bound lookup, no redirects, 1 KB response cap)
  - dispatchDelivery (CAS claim, per-attempt log, retry) and sweepDeliveries
  - webhook queue worker (localConcurrency 4, retryLimit 0) and sweep wiring
affects: [02-11, 02-12, 02-16]
tech-stack:
  added: []
  patterns: ["claim before send via updateMany on attempts", "outbox row is the source of truth, pg-boss jobs are disposable and recovered by a sweep", "sign at send time, store the body once"]
key-files:
  created:
    - lib/webhooks/sign.ts
    - lib/webhooks/schedule.ts
    - lib/webhooks/ssrf.ts
    - lib/webhooks/send.ts
    - lib/webhooks/dispatch.ts
    - lib/jobs/handlers/webhook.ts
    - tests/unit/webhooks/sign.test.ts
    - tests/unit/webhooks/schedule.test.ts
    - tests/unit/webhooks/ssrf.test.ts
    - tests/integration/webhook-dispatch.test.ts
  modified:
    - lib/jobs/queues.ts
    - lib/jobs/start.ts
    - lib/jobs/handlers/sweep.ts
    - tests/unit/kernel-guard.test.ts
    - tests/integration/sweeper.test.ts
key-decisions:
  - "A blocked or inactive delivery also gets a WebhookAttempt row (status null, durationMs 0) so attempts always equals the number of log rows"
  - "A failing extraction sweep still propagates after the webhook sweep has run (try/finally), a failing webhook sweep is only logged"
  - "The loopback names (localhost, 127.0.0.1, ::1) are allowed over http and https when allowLocal; every other private host stays blocked"
requirements-completed: [FR-API-03]
duration: 40min
completed: 2026-11-10
---

# Phase 2 Plan 07: Webhook dispatcher Summary

Outbox rows are now sent as HMAC-signed POSTs by a pg-boss worker, retried on the fixed schedule 60/120/240/480/960/1920 s (7 attempts), logged one WebhookAttempt per attempt, and guarded against SSRF at send time.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Pure signing, retry schedule and SSRF classification | 5d7eba2 |
| 2 | Send, dispatch with CAS claim, attempt log, sweep, guard allow-list | 2ec3559 |
| 3 | Queue, worker and sweep wiring | 8de31d2 |

## What was done

- `sign.ts`: `t=<unix>,v1=<hex>` over `<t>.<body>`; `verifyWebhook` checks the header shape, a 300 s window and uses `timingSafeEqual`.
- `ssrf.ts`: `net.BlockList` with the ranges from the plan; `checkWebhookUrl` rejects credentials, non-https (http only for the three loopback names with `allowLocal`), IP literals (decimal and hex forms are normalised by `new URL`), trailing-dot and `.localhost` names; `makeSafeLookup` resolves with `all: true`, refuses if any answer is blocked (code `SSRF_BLOCKED`) and answers in either call style. The file does not read the environment.
- `send.ts`: signature `t` taken at send time (overridable with `nowS` for tests), headers Content-Type, User-Agent `CMR-Flow-Webhook/1`, X-CMR-Signature, X-CMR-Event, X-CMR-Event-Id (body `id`), X-CMR-Delivery. Hard 10 s timeout (socket timeout plus `AbortSignal.timeout`), `agent: false`, no redirect handling, response read up to 1 KB then destroyed. Errors become `{status: null, error: <code>}`; the secret and headers never enter the result.
- `dispatch.ts`: claim by `updateMany({attempts: attempt - 1, deliveredAt: null, failedAt: null})`; inactive or deleted subscription and send-time SSRF failures close the delivery without retry; the send is outside the transaction, the attempt row and the delivery update are one `$transaction`; the next attempt is enqueued after commit (`startAfter`, `retryLimit: 0`, `singletonKey id:attempt`), a failed enqueue is only logged. `sweepDeliveries` takes up to 100 rows overdue by more than 2 minutes, closes rows with `attempts >= 7`, otherwise moves `nextAttemptAt` (guarded by the same overdue condition) and enqueues `attempts + 1`.
- Queue: `WEBHOOK_QUEUE_OPTIONS {expireInSeconds: 30, retryLimit: 0}` on `createQueue` and again on `updateQueue` (verified on the existing test-DB queue: retryLimit 0). `start.ts` registers the webhook handler with `localConcurrency: 4`, others 1. `sweepHandler` runs `sweepDeliveries` after `sweepStuck`, and the initial sweep goes through `sweepHandler`.
- Kernel guard: `webhookAttempt` added to the forbidden receivers; `lib/webhooks/dispatch.ts` may use only `webhookDelivery.update|updateMany` and `webhookAttempt.create`. Self-test extended (bad calls elsewhere, allowed and still-forbidden calls inside dispatch.ts). Checked once by temporarily adding `tx.webhookAttempt.create` to another file: the guard failed, then the file was removed.

## Verification

- Unit: `sign`, `schedule`, `ssrf` (48 tests) and `kernel-guard` pass; `pnpm test:unit` 53 files, 660 tests pass.
- Integration: `webhook-dispatch` (11 tests: delivery with headers, signature and byte-identical body; 500 with 60 s retry and a different `t` on attempt 2; 7 attempts then failed with the exact enqueue delays; duplicate skip; two concurrent claims; inactive and deleted subscription; SSRF-blocked URLs; 3xx not followed; hanging receiver cut; failing enqueue; sweep), `sweeper` (incl. the new sweepHandler test) and `boss-from-prisma`: 20 tests pass.
- `pnpm lint` and `pnpm typecheck` clean.
- `grep -rn "webhookDelivery\.\(update\|updateMany\)" app lib scripts prisma` lists only `lib/webhooks/dispatch.ts`; `grep -c throw lib/jobs/handlers/webhook.ts` is 0.

## Deviations from Plan

None - plan executed as written. Small additions: `timeoutMs` on `DispatchDeps` (needed to test the hanging receiver quickly) and `nowS` on the send request.

## Known Stubs

None.

## Threat Flags

None. T-02-27 to T-02-33 are mitigated as planned: SSRF checks at send time and on the socket, fresh signature per attempt, attempt row in the same transaction as the delivery update, concurrency 4 with a 10 s hard timeout, CAS claim with retryLimit 0, no secrets in `lastError`, and a single-file guard exception.

## Notes for later plans

- Plan 11 (registration) should call `checkWebhookUrl(url, {allowLocal})` with `allowLocal` from the raw `process.env.NODE_ENV` (development or test), as the dispatcher does.
- A delivery is closed as failed with `lastError` `subscription inactive` or `SSRF_BLOCKED: <reason>`; the delivery log (plan 12) can show these next to HTTP statuses. Failed attempts that never reached the network have `status` null.
- Delivery to a loopback receiver is only testable in Vitest (NODE_ENV=test); Playwright runs production mode where the local exemption is off.
- No reproduction of the seed.test.ts idempotency flake in this plan (only the three relevant integration files were run).

## Self-Check: PASSED

Files found: lib/webhooks/{sign,schedule,ssrf,send,dispatch}.ts, lib/jobs/handlers/webhook.ts, the three unit tests and tests/integration/webhook-dispatch.test.ts. Commits found: 5d7eba2, 2ec3559, 8de31d2.
