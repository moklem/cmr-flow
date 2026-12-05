---
gsd_state_version: 1.0
milestone: v1.0
milestone_name: milestone
status: executing
stopped_at: Completed 03-13-PLAN.md (render.yaml and DEPLOY.md with reset rule and DB recreation runbook, DEMO.md pitch script, SPEC 21 and 24.14, CLAUDE.md fixed decisions, PRIVACY risk notes)
last_updated: 2026-11-18T03:00:00.000Z
last_activity: 2026-11-18
progress:
  total_phases: 4
  completed_phases: 2
  total_plans: 42
  completed_plans: 40
  percent: 95
---

# Project State

## Project Reference

See: .planning/PROJECT.md (updated 2026-11-02)

**Core value:** A signed paper or digital CMR after delivery (POD, box 24) becomes a checked, order-matched digital record within a minute of DSV first touching it, with no manual typing in the back office.
**Current focus:** Phase 3 — Live extraction, hardening and demo (pitch scope, Module B)

## Current Position

Phase: 3
Plan: 03-01 to 03-10 and 03-13 complete (11 of 13 plans executed; 03-11 and 03-12 open)
Status: Phase 3 executing
Last activity: 2026-11-17 - Phase 2 verified and completed (visual check approved, arrival QR workflow added as quick task 261110-q7a)

Progress: [█████████░] 95% (40 of 42 plans; Phase 3: 11 of 13 executed)

## Performance Metrics

**Velocity:**

- Total plans completed: 12
- Average duration: - min
- Total execution time: 0.0 hours

**By Phase:**

| Phase | Plans | Total | Avg/Plan |
|-------|-------|-------|----------|
| 01 | 12 | - | - |

**Recent Trend:**

- Last 5 plans: -
- Trend: -

*Updated after each plan completion*
| Phase 01 P01 | 45min | 3 tasks | 40 files |
| Phase 01 P02 | 50min | 3 tasks | 17 files |
| Phase 01 P03 | 75min | 3 tasks | 40 files |
| Phase 01 P04 | 70min | 2 tasks | 17 files |
| Phase 01 P05 | 60min | 3 tasks | 24 files |
| Phase 01 P06 | 110min | 3 tasks | 34 files |
| Phase 01 P07 | 35min | 3 tasks | 38 files |
| Phase 01 P09 | 50min | 3 tasks | 39 files |
| Phase 01 P08 | 70min | 3 tasks | 20 files |
| Phase 01 P10 | 70min | 2 tasks | 27 files |
| Phase 01 P11 | 110min | 3 tasks | 44 files |

## Accumulated Context

### Decisions

Decisions are logged in PROJECT.md Key Decisions table.
Recent decisions affecting current work:

- [Roadmap]: 4 coarse phases following research SUMMARY; Phases 1 and 2 intentionally not merged
- [Roadmap]: Development runs in EXTRACTION_MODE=mock until the OpenRouter key exists; live tuning is Phase 3 (swapped 2026-11-17)
- [Roadmap]: Webhook outbox rows are written by the Phase 1 kernel; the dispatcher, retries and API arrive in Phase 2
- [Roadmap]: Orders page (FR-O-04) sits with Module A (now Phase 4) because its create-CMR action needs Module A
- [Roadmap 2026-11-17]: Phases 3 and 4 swapped because Module A is not in the pitch; Phase 3 = live extraction, hardening, demo (Module B scope), Phase 4 = Module A plus deferred `/c/*` offline shell and e2e scenarios 3 and 4 (SPEC 24.13)
- [Roadmap]: Stretch (v2) items from REQUIREMENTS.md are not mapped to any phase
- [Phase 01]: Plan 01-01: Spike S1 passed (pg-boss fromPrisma(tx) on Prisma 7.10.1); S2 passed (long-path build in place)
- [Phase 01]: Plan 01-01: env and prisma are lazy Proxies; package.json type=module; pino-pretty is a runtime dependency
- [Phase 01]: 01-02: Added PodStatus enum and Order.podStatus (FR-X-02) to init schema
- [Phase 01]: 01-02: e2e global setup resets only public schema of cmr_e2e (webServer starts before globalSetup)
- [Phase 01]: createCmr inserts CmrRecord first and retries the tx on P2002/P2034/40001/40P01 so a captureKey race returns the existing record — 20-way same-key test: 1 created, 19 replays
- [Phase 01]: ActorProfile upsert uses a non-empty no-op update ({identityKey}) to stay on native ON CONFLICT — empty update falls back to find-then-create and races
- [Phase 01]: 01-04: mutate() locks the CmrRecord row before the eventKey check; tamper script runs in a transaction and always re-enables triggers
- [Phase 01]: 01-05: goodsConfidence is one plain number for all goods leaves; weight bound >=44000 invalid; isoCountries injected into validateFields
- [Phase 01]: 01-06: upload via XMLHttpRequest for real progress, 90 s timeout kept; client quality thresholds uncalibrated until real phone photos exist
- [Phase 01]: 01-07: provider.data_collection defaults to allow for free-tier slugs, deny otherwise; explicit OPENROUTER_DATA_COLLECTION wins; boot check warns for free-tier + deny
- [Phase 01]: 01-07: kernel mutate() accepts projection-only plans (events []) for transient pipeline states; rawSha256 is the sha256 of the canonical JSON of the raw model body
- [Phase 01]: 01-09: office session is a stateless HS256 JWT cookie; CSRF via Origin == APP_BASE_URL; approve blocked by block flags; no proxy.ts
- [Phase 01]: Auto-approval needs exact printed order ref, clean validators/comparison and document box-24 evidence; user-typed box-24 is a claim; one of signature/stamp suffices; clerk decisions sticky
- [Phase 01]: 01-10: a clerk edit or hand-linked order never promotes a record to APPROVED; approval stays an explicit clerk action (T-01-55)
- [Phase 01]: 01-10: hand-linked order survives later edits via the last matched event (by office) passed as manualOrderId
- [Phase 01]: 01-11: box-24 acknowledgement on the phone is stored as hashed assertion data, not evidence; Not signed always yields POD_INCOMPLETE; status page polls until the office decided
- [Phase 03]: 03-03: NL and PL driver catalogues are machine-translated by Claude, no human check (D-10); parity test reads messages/ from disk so the EN fallback cannot hide gaps
- [Phase 03]: 03-03: e2e on this machine needs a prebuilt app: playwright webServer build exceeds 240 s, so run pnpm build, start pnpm start on port 3100 with the e2e env, then run specs (reuseExistingServer)

- [Phase 03]: 03-01: serwist, @serwist/turbopack 9.5.13, @axe-core/playwright 4.14.0 and esbuild 0.28.2 pinned exactly after a delegated registry check; WebKit browser installed; env gained EXTRACTION_TIMEOUT_MS, EXTRACTION_REASONING, EXTRACTION_DEBUG_ERRORS, ARRIVAL_LINK_DAYS, CAPTURE_LINK_DAYS
- [Phase 03]: 03-01: Playwright webServer timeout raised to 600 s (slow Windows production build); plan 03-08 starts from this value
- [Phase 03]: 03-04: static unsafe-inline CSP without nonce, no unsafe-eval in production; the e2e ignores only zod's Function('') probe report; public GET lookups limited per IP in three buckets (120 lookup, 300 status, 60 file per minute); arrival links default to 7 days, capture links to 90, Demo dock renewed on every seed
- [Phase 03]: 03-05: a provider 400 fails the record at once and a 429 is left to the queue retryDelay (45 s, backoff); extract queue expiry is 2 x EXTRACTION_TIMEOUT_MS + 30 s; content-JSON answers are always partial (confidence cap 0.5); sendPing in scripts/check-model.ts is the seam for the 03-09 ledger
- [Phase 03]: 03-07: replay misses are non-retryable transport errors (kind bad_request) so the handler fails the record at once; recordings are keyed by sanitised model slug directory with stem, sha256 and 64-bit dHash (Hamming <= 10) resolution; replay answers carry provider replay:<recorded> and replay: true; EXTRACTION_FALLBACK=replay is a decorator (FallbackExtractionClient) that rethrows the original live error on a miss
- [Phase 03]: 03-02: user waived the 6-photo target (2026-11-18); one Android photo of a monitor (variant screen, safetyGate false) is committed; quality thresholds unchanged and still uncalibrated (n=1, size 821 px copy fails only the short-side rule); real-device checks and calibration move to 03-12

- [Phase 03]: 03-08: the a11y spec measures every driver screen (axe WCAG 2.0/2.1 A and AA, 48 px targets, 18 px body, 16 px text floor, one primary per screen state) in EN and the long screens in DE, NL, PL at 360x640; page actions are a 2 x 2 grid at 16 px; iPhone SE WebKit project runs a driver-flow subset (29 tests) with five Chromium-only tests excluded by grepInvert; exactly four tests carry @scenario1, 2, 5, 6
- [Phase 03]: 03-09: eval gate part two (printed order ref) covers only the five typed stems in fixtures/eval-gate.json; the one screen phone photo (safetyGate false) is read and reported, never gated or a negative; local ledger .eval-ledger.json counts every eval call and every check:model --ping (margin 2 under 50 per UTC day); replay reports are saved as replay-<set>.json; the ping is counted in every mode because it always sends a real request

- [Phase 03]: 03-10: reset contract fixed (POST /api/internal/office/demo-reset, page /admin/demo, typed word RESET, response {ok, seeded[], missing[], orders}, 404 unless ALLOW_DEMO_RESET); the button seeds demo records from fixtures/demo-records.json through createCmr and the replay client from EXTRACTION_REPLAY_SET, default set nvidia__nemotron-3.5-super-vl__free (DEFAULT_DEMO_REPLAY_SET in lib/demo/seed-records.ts, provisional until plan 03-11 locks the model); a stem without a usable recording is skipped and reported as missing; pnpm db:reset-demo leaves the inbox empty (no web process)
- [Phase 03]: 03-13: docs and config only; ALLOW_DEMO_RESET is true in render.yaml with a strong-password warning and must go back to false after 2026-12-09; DB recreation runbook (delete, recreate same name and region, set DATABASE_URL by hand, redeploy, reset button, reprint QR, smoke) with a 2026-12-02 deadline; the model slug in DEMO.md, SPEC 24.14 and DEPLOY.md is a marked placeholder until 03-11 locks it and 03-12 fills it; CLAUDE.md research sections (STOP-SHIP and STACK, generated) still recommend anthropic slugs and were left untouched

### Pending Todos

None yet.

### Blockers/Concerns

- Research decisions D1-D7 and D10 need user approval before Phase 1 starts (model slug and forced tool choice, original-bytes storage, Render paid tier, audit locking, Prisma 7.10.1 pin, non-strict tool schema, pseudonymous actorRef)
- D13: repo path is long with spaces; consider a short path (e.g. C:\dev\cmr-flow) or enable Windows long paths before pnpm install
- No OpenRouter key yet; live extraction behavior unverified
- Verify e-CMR party list (Belgium, Serbia, 42 parties) on UN Treaty Collection before demo

## Deferred Items

Items acknowledged and carried forward from previous milestone close:

| Category | Item | Status | Deferred At |
|----------|------|--------|-------------|
| *(none)* | | | |

### Quick Tasks Completed

| # | Description | Date | Commit | Directory |
|---|-------------|------|--------|-----------|
| 261103-r7w | Phone flow without extraction wait; strict quality gate; always human approved | 2026-11-03 | cfaa069 | [261103-r7w-phone-flow-without-extraction-wait-and-a](./quick/261103-r7w-phone-flow-without-extraction-wait-and-a/) |
| 261104-3as | Driver attestation (one checkbox: readable and signed), whole-photo preview with loupe, no auto-approval wording | 2026-11-04 | 4b0e294 | [261104-3as-driver-attestation-step-readable-and-sig](./quick/261104-3as-driver-attestation-step-readable-and-sig/) |
| 261104-4x3 | Phone flow as separate screens: photo check (fixed magnifier, bullets, tick), then pages and signature; no scrolling, fixed button position | 2026-11-04 | 4b8a436 | [261104-4x3-phone-flow-as-separate-screens-without-s](./quick/261104-4x3-phone-flow-as-separate-screens-without-s/) |
| 261104-j72 | Driver contact after Send: email or phone, typed twice, saved once, changeable, office sees it | 2026-11-04 | c72584d | [261104-j72-driver-contact-banner-after-send-email-o](./quick/261104-j72-driver-contact-banner-after-send-email-o/) |
| 261110-q7a | Arrival at terminal: individual QR code per truck visit (driver page /a/<token>, Arrivals page, POST /api/v1/arrivals, order pre-linked) | 2026-11-10 | bb3119c | [261110-q7a-arrival-at-terminal-qr-workflow](./quick/261110-q7a-arrival-at-terminal-qr-workflow/) |
| 261201-aa1 | Automatic approval at an order match of at least 0.80 (AUTO_APPROVE_MIN_MATCH), hard stops go to a clerk (SPEC 24.15) | 2026-12-01 | 1b7d527 | [261201-aa1-auto-approve-at-80-percent-order-match](./quick/261201-aa1-auto-approve-at-80-percent-order-match/) |
| 261202-pit | Pitch delivery A.I.R. Distillations to Sarajevo: order 100011, forced mock scenario, printable CMR, rate limit multiplier, empty-inbox reset, load test (SPEC 24.16) | 2026-12-02 | 0052c6a | [261202-pit-pitch-air-distillations-demo](./quick/261202-pit-pitch-air-distillations-demo/) |
| 261205-arc | Pitch archive: 16 invented, already decided records over four weeks for search and audit (DEMO_ARCHIVE_RECORDS, pnpm pitch:archive); route column removed from the records list, search matches the city (SPEC 24.17) | 2026-12-05 | 9ec104f | [261205-arc-pitch-archive-records-search-demo](./quick/261205-arc-pitch-archive-records-search-demo/) |

## Session Continuity

Last session: 2026-11-02T23:19:36.930Z
Stopped at: Phase 3 context gathered
Resume file: .planning/phases/03-live-extraction-hardening-and-demo/03-CONTEXT.md
