---
phase: 03-live-extraction-hardening-and-demo
plan: 05
subsystem: extraction
tags: [openrouter, free-models, retry, pg-boss, latency, check-model, vitest]

requires:
  - phase: 03-live-extraction-hardening-and-demo
    provides: EXTRACTION_TIMEOUT_MS, EXTRACTION_REASONING, EXTRACTION_DEBUG_ERRORS env keys (plan 03-01)
provides:
  - ExtractionTransportError with kind (rate_limit, bad_request, timeout, server, network) and retryAfterSeconds
  - OpenRouterClient with timeout from env, reasoning parameter only when configured, status-only error logging with an opt-in debug detail, injectable test seams
  - Content-JSON salvage in parseCompletion (plain or fenced) as partial with repairs content-json
  - extractQueueOptions(timeoutMs) (expiry 2 x timeout + 30 s, retryDelay 45 s, backoff) applied with updateQueue
  - Bounded model calls (no in-process retry after a transport error or a first call over 30 s), extraction.call counter, totalMs and captureToExtractedMs on the done line
  - check:model with context length, max completion tokens, reasoning support, providers, 14-day expiry warning, --model, --tool-choice and --ping
affects: [03-07 replay client, 03-09 eval ledger (wires recordCall into sendPing), 03-11 live eval, 03-12 deploy (EXTRACT_MAX_SWEEPS=1)]

tech-stack:
  added: []
  patterns:
    - "Client test seams via constructor options (fetchFn, apiKey, timeoutMs, debugErrors, config) so unit tests never touch env or the network"
    - "Retry layers are explicit: the client never retries, the pipeline retries only unusable output after a fast call, the queue spaces transport retries"

key-files:
  created:
    - tests/fixtures/openrouter/completion-content-json.json
    - tests/fixtures/openrouter/completion-content-fenced.json
    - tests/unit/jobs/queues.test.ts
  modified:
    - lib/extraction/client.ts
    - lib/extraction/openrouter.ts
    - lib/extraction/parse.ts
    - lib/extraction/salvage.ts
    - lib/extraction/pipeline.ts
    - lib/extraction/bootcheck.ts
    - lib/jobs/queues.ts
    - lib/jobs/handlers/extract.ts
    - scripts/check-model.ts
    - tests/unit/extraction/openrouter.test.ts
    - tests/unit/extraction/parse.test.ts
    - tests/unit/extraction/bootcheck.test.ts
    - tests/integration/extract-pipeline.test.ts

key-decisions:
  - "A provider 400 fails the record at once in the handler (a retry would only spend more of the 50 free calls); a 429 and the other kinds are rethrown and spaced by the queue retryDelay"
  - "Content-JSON answers always return status partial (every confidence capped at 0.5) even when every key validates; JSON with no known key is a retry"
  - "Debug error logging reads the HTTP error body only when EXTRACTION_DEBUG_ERRORS is true and then logs only upstream message and provider name, truncated to 300 characters"
  - "salvage.ts gained the pure extractJsonFromContent helper; the confidence cap itself was already applied by the pipeline on partial"

patterns-established:
  - "extraction.call log line per model call with {cmrId, n, status}, the counter for the daily cap"

requirements-completed: [NFR-01, NFR-08]

duration: ~60min
completed: 2026-11-17
---

# Phase 3 Plan 05: Free-model live client, bounded retries and latency logs Summary

**The OpenRouter client now classifies 429, 400 and timeouts, reads free-model answers given as JSON in message content, cannot multiply its own requests (no in-process retry after a transport error or a slow first call, queue retry delay, expiry above twice the timeout), logs per-record latency, and `check:model --ping` smoke-tests a model with one call.**

## Performance

- **Duration:** about 60 min
- **Completed:** 2026-11-17
- **Tasks:** 3
- **Files:** 16 (3 created, 13 modified)

## Accomplishments

- `ExtractionTransportError` keeps its old `(message, status)` constructor and gains `kind` (derived from the status when not given) and `retryAfterSeconds` from `Retry-After`. `OpenRouterClient` reads the timeout from `EXTRACTION_TIMEOUT_MS` (the 60 000 constant is gone), sends `reasoning: {effort}` or `{enabled: false}` only when `EXTRACTION_REASONING` is set, and logs only the HTTP status on errors. A 429 additionally logs `X-RateLimit-Remaining` and `Retry-After`. With `EXTRACTION_DEBUG_ERRORS=true` it also logs the upstream message and provider name, 300 characters at most, never the request or the key.
- `parseCompletion` takes the first balanced JSON object from message content (plain, fenced, or inside prose) when there is no tool call, validates it per key like tool arguments and returns `partial` with `repairs` containing `content-json`; the pipeline then caps every confidence at 0.5. Prose and JSON without any known key remain `retry`.
- `extractQueueOptions(timeoutMs)` gives `expireInSeconds = 2 * ceil(timeout/1000) + 30` (150 for the default, 390 for the 180 s maximum), `retryLimit` 1, `retryDelay` 45 and `retryBackoff`. `ensureQueues` creates the queue with these and calls `updateQueue`, so the already deployed queue (expiry 90, no delay) picks them up on the next boot.
- `runExtraction` retries unusable output once only when the first call took 30 s or less; a transport error propagates after one call. The extract handler fails a provider 400 immediately and lets a 429 retry after the queue delay. Every model call logs `extraction.call` with `{cmrId, n, status}`; the done line now carries `latencyMs`, `totalMs` and `captureToExtractedMs` (finish time minus `capturedAt`, deterministic with the injected `now`).
- `pnpm check:model [--model <slug>] [--tool-choice forced|auto] [--ping]`: prints context length, max completion tokens, reasoning support, endpoint providers and the tool-choice table, and warns when the slug expires within 14 days. `--ping` sends exactly one request (function `sendPing`, the seam for the 03-09 ledger) with `fixtures/cmr-images/pod-clean-100002.jpg`, prints status, latency, provider, model, parse status and the number of non-null wire fields, states "uses 1 of the 50 free requests per day", prints whether the key is set and nothing else about it, and catches `ExtractionTransportError` to print kind and status. Without `--ping` no model call is made.

## Task Commits

1. **Task 1: Classified errors, timeout and reasoning settings, content-JSON salvage** - `64797fd` (feat)
2. **Task 2: Bounded retry layers, queue expiry and delay, per-record latency log** - `6ea7800` (feat)
3. **Task 3: Boot check detail and check:model --ping** - `a52bfef` (feat)

## Verification

- `pnpm vitest run --project unit`: 71 files, 878 tests pass (new: 65 extraction tests in the extraction folder, 7 queue tests, bootcheck detail and argument tests).
- `pnpm vitest run --project integration tests/integration/extract-pipeline.test.ts tests/integration/sweeper.test.ts`: 27 tests pass, including one call each for a 429-kind error, a 400-kind error and a 31 s first answer, the 30 s boundary still retrying once, the `extraction.call` counter and the `captureToExtractedMs` assertion.
- `pnpm lint` and `pnpm typecheck` are green.
- No live OpenRouter call was made: all client tests inject `fetch`; the script was only run with an invalid argument.

## Deviations from Plan

None - plan executed as written. Two notes:

- `lib/extraction/salvage.ts` was listed in the plan; the confidence cap needed no change (the pipeline already caps on `partial`), so the file only gained the pure JSON extraction helper.
- A first attempt to patch files with a Python heredoc and a `sed` backtick substitution mangled `lib/extraction/bootcheck.ts` once; the uncommitted file was restored with `git checkout -- <file>` and rewritten. Nothing reached a commit.

## Issues Encountered

None that remain. The unit run prints a few pino warning lines from the error-classification tests (expected, status-only logs).

## Notes for later plans

- The sweeper's stuck window is 120 s while a slow job may now run up to the 150 s expiry. The sweeper re-send uses `singletonKey` with `singletonSeconds: 120` and is capped by `EXTRACT_MAX_SWEEPS`; plan 03-12 sets that to 1 on Render. If 03-11 shows slow free models, consider raising the sweeper window to above the queue expiry.
- Plan 03-09 must call its ledger `recordCall` inside `sendPing` in `scripts/check-model.ts` so pings share the daily count with eval calls.

## Known Stubs

None.

## Threat Flags

None. T-03-18 to T-03-21 are mitigated as planned: status-only logging with the key used only in the request header, content-JSON capped and per-key validated, no retry amplification, bounded timeout with the job abort signal forwarded.

## Self-Check: PASSED

- Commits 64797fd, 6ea7800, a52bfef exist.
- Created files exist: tests/fixtures/openrouter/completion-content-json.json, completion-content-fenced.json, tests/unit/jobs/queues.test.ts.
