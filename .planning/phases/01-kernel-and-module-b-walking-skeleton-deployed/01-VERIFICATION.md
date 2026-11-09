---
phase: 01-kernel-and-module-b-walking-skeleton-deployed
verified: 2026-11-09T00:00:00Z
status: human_needed
score: 7/7 must-haves verified
overrides_applied: 0
re_verification: false
gaps: []
deferred:
  - truth: "Capture QR codes are printable (second half of FR-B-01 text: 'capture QR codes')"
    addressed_in: "Phase 2"
    evidence: "Phase 2 success criterion 3: 'A clerk can open a printable A4 sheet of capture QR codes in four languages' (FR-O-05). Phase 1 delivers the /s/{captureToken} flow and a seeded 'Demo dock' capture link URL."
  - truth: "Live OpenRouter extraction measured against real photos (accuracy, latency)"
    addressed_in: "Phase 4"
    evidence: "Phase 4 success criterion 1: 'With the live OpenRouter model, pnpm eval:extract prints a per-field accuracy and false-signature table ... median capture-to-extracted under 30 s'"
  - truth: "Quality-gate thresholds calibrated on real phone photos; old Android / iOS Safari 16 / WebKit checked"
    addressed_in: "Phase 4"
    evidence: "Phase 4 success criterion 2: 'driver pages load ... on Chrome Android (2021+) and iOS Safari 16+, camera capture works on both real devices'"
human_verification:
  - test: "Push the 13 local commits and redeploy, then run the hosted smoke check"
    expected: "origin/main contains CR-01, CR-02 and WR-01..WR-08 fixes; Render redeploys; `pnpm tsx scripts/smoke-deploy.ts` against https://cmr-flow.onrender.com passes (health, upload with x-capture-token header, extraction DONE, NEEDS_REVIEW, verify page). Then /v/{token} of a fresh record shows 'Integrity check passed' and the Audit tab shows no failure list."
    why_human: "The deploy target is GitHub main (remote main is still 0deee78 from 2026-11-04; local HEAD cdccdec is 13 commits ahead). Pushing and watching the Render build is a human/credentialed step; the hosted service currently runs the pre-review build."
  - test: "Real-phone walkthrough of the final click-through flow (already done once by the user, per orchestrator)"
    expected: "Language/name, moment, photo, quality gate, per-photo check with pinch zoom, pages screen with signature tick, Send, receipt and verify QR immediately, contact sheet once; no screen scrolls; offline capture uploads exactly once when signal returns"
    why_human: "Camera, touch gestures, sunlight, real network loss and PWA behaviour cannot be observed from code or Playwright emulation"
  - test: "Old Android Chrome (2021) and iOS Safari 16 / WebKit run of the driver flow"
    expected: "dvh layout without scroll, createImageBitmap EXIF orientation, canvas size cap, IndexedDB queue, camera return all work"
    why_human: "Known accepted limit; only Chromium (Pixel 7 emulation) is covered by e2e. Formal owner is Phase 4 / NFR-02."
  - test: "Live OpenRouter extraction with a real key and chosen model"
    expected: "`pnpm check:model` passes, `pnpm eval:extract` prints sensible accuracy, a real photo yields a record with per-field confidence"
    why_human: "Needs the user's OPENROUTER_API_KEY and model slug; live path has never run (mock mode only). Known accepted limit."
  - test: "Quality-gate thresholds on real photos (blur variance 60, dark < 60, bright > 250, short side 1000)"
    expected: "Sharp sunlit photos pass; blurred or dark photos fail; few false rejections"
    why_human: "Thresholds are uncalibrated by design (Phase 4); needs real photos"
  - test: "German copy and office layout review"
    expected: "DE strings read correctly to a native speaker; office record page is usable at laptop sizes other than 1280x800"
    why_human: "Visual and linguistic judgement; no native review or axe/Lighthouse run exists"
  - test: "Keep-alive on the free Render service"
    expected: "An external pinger (UptimeRobot, 5 min) or the GitHub keepalive workflow keeps /api/health warm so the in-process pg-boss worker does not sleep during a demo"
    why_human: "Optional external pinger is not set up (known accepted limit); GitHub cron fallback is not punctual. Free Postgres expires 2026-12-03."
---

# Phase 1: Kernel and Module B walking skeleton (deployed) Verification Report

**Phase Goal:** A driver, dock worker or consignee staff member can photograph a signed paper CMR without logging in, and DSV staff see a checked, order-matched, integrity-verifiable record in a minimal back office, running on a deployed Render URL.
**Verified:** 2026-11-09
**Status:** human_needed (all code-level truths verified, no gaps; human-only checks listed)
**Re-verification:** No, initial verification

Scope note: the PLAN and SUMMARY text for the phone confirm screen, auto-approval and processing wait is obsolete. Per the orchestrator instruction the current ROADMAP success criteria and SPEC 24.4 to 24.10 were used as the contract. Nothing from the older behaviour is reported as a gap. Test suites were not re-run (orchestrator reported: lint and typecheck clean, 63 files / 674 unit+integration tests, 45 e2e tests passed). Evidence below is from reading code, tests and data files, plus three read-only HTTP checks of the hosted URL.

## Goal Achievement

### Observable Truths (ROADMAP success criteria 1 to 5, plus two cross-cutting truths)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Driver opens `/s/{token}` with no login, picks language and moment, photographs 1-4 pages through a strict quality gate (Retake primary, keeping needs two logged steps), checks each photo on its own screen (zoom, requirements, one tick), sees pages (reorder/retake/remove/add), ticks signature, Send, receipt + verify QR at once; breadcrumbs; no scrolling; contact asked once; offline queue uploads exactly once | VERIFIED | `app/(field)/s/[token]/CaptureShell.tsx` (steps language, moment, pages; `Breadcrumbs` with way back; sent capture goes straight to `DoneStep`). `components/field/PagesStep.tsx` (candidate -> `PhotoCheckScreen` with per-photo tick, `PagesScreen` with move/remove/undo/retake/add, signature tick, `canSend`). `lib/client/quality-gate.ts` reducer: `failed -> confirmKeep -> kept` only via sendAnyway then keep; Retake/Escape close. `lib/client/attestation.ts` `canSend` needs all photos confirmed AND signature tick for exactly these pages. `DoneStep.tsx` shows receipt, `VerifyQr`, Check status, and `ContactSheet` when no saved contact. `lib/client/queue.ts` writes to IndexedDB before first attempt, same `captureKey` on retries, backoff 5/15/45/135/300 s, triggers on open/online/visibilitychange. Server `app/api/internal/captures/route.ts` idempotent via `captureKey` (200 replay vs 201), rate limit, content-length and `x-capture-token` checked before reading body. E2E: `capture-flow`, `capture-offline` (offline then exactly one record, lost response retried), `attestation` (screens A/B, tick reset, breadcrumbs, no-scroll at 360x640/390x844/Pixel 7), `driver-contact`. Real-phone walkthrough by user per orchestrator. |
| 2 | Within about a minute, mock extraction yields a record with per-field confidence, order match (matched/suggested/unmatched) and flags; office sees amber low-confidence fields; delivery without box-24 signature carries blocking `POD_INCOMPLETE` | VERIFIED | `lib/extraction/pipeline.ts` (`runExtraction`: model call outside any transaction, one retry, then one `mutate()` with eventKey `extracted:<id>` writing version 1, `extracted` event with model/usage/latency/rawSha256, projection). `lib/extraction/mock.ts` + `fixtures/cmr-images/*.expected.json` (9 invented fixtures, `MOCK_LATENCY_MS` 1500). `lib/cmr/decide.ts` runs validators (`lib/validation/rules.ts`), `matchOrder` (exact ref then scored: MATCHED/SUGGESTED/UNMATCHED), `compareWithOrder`, duplicate check, `evaluate`. `lib/validation/evaluate.ts`: `POD_INCOMPLETE` from document evidence only (source != user) at delivery. `lib/cmr/tone.ts` office tone ok/warn/bad by confidence (amber `warn` 0.6-0.9). E2E `scan-pod-unsigned` (POD_INCOMPLETE, approve refused 422 BLOCKING_FLAGS), `scan-pod-clean`. `fixtures/eval-report.json` mock run 99/99, false-signature 0/3 (proves plumbing only). Latency under a minute is not measured against a live model (NFR-01, Phase 4). |
| 3 | Every read record lands in "Needs review" and is approved only by a clerk; flags for reservations, mismatches, non-CMR, duplicates shown; rejected capture shows reason and re-scan on the driver status page | VERIFIED | `decideInTx` never sets APPROVED; extraction projection sets `NEEDS_REVIEW`. Kernel guard in `lib/cmr/service.ts` lines 353-361 throws unless `actorInput.kind === 'office_user'` when a plan approves (status, `approved` event or `cmr.approved` webhook); test `tests/integration/approval-guard.test.ts`. `lib/cmr/review.ts` approve (422 BLOCKING_FLAGS, 409 NOT_REVIEWABLE) and reject (reason 3-500 chars). `lib/office/inbox-query.ts` defaults to `NEEDS_REVIEW`. Flags in `evaluate.ts`: `RESERVATIONS_LOADING/DELIVERY`, `DATA_MISMATCH`, `NOT_A_CMR`, `DUPLICATE_SUSPECTED`, `ORDER_UNMATCHED/SUGGESTED`, `QUALITY_OVERRIDE`, `LOW_CONFIDENCE`, `EXTRACTION_PARTIAL`. Status document `lib/cmr/capture-status.ts` returns `rejectReason` and `rescanUrl`; `components/field/StatusCard.tsx` renders reason and "Scan again". E2E `status-rejected`, `office-review`. |
| 4 | Clerk logs in, opens a record, sees images, colour-coded fields, order match panel, versions, audit trail, the driver's confirmation and driver contact (call, WhatsApp, email), edits a field (new version), approves or rejects | VERIFIED | `app/(office)/cmr/[id]/page.tsx` composes `PageImages` (pan/zoom), `OrderPanel`, `FieldGrid` (registry-driven groups, inline edit), tabs Fields/Flags/Versions/Audit, `DriverAttestation`, `DriverContact`. `components/office/DriverContact.tsx` builds `tel:`, `https://wa.me/<digits>`, `mailto:` from normalised values only; `lib/office/driver-contact.ts` is office-only (import-boundary test). Login via env users, scrypt, signed JWT cookie (`lib/auth/session.ts`), CSRF Origin check in `defineRoute`. Edit route creates a version (`lib/cmr/office-edit.ts`), CR-02 reopens an approval when values, order link or blocking flags change (`decideInTx`, event `reopened`, `cmr.needs_review`). E2E `office-edit-verify` (edit packages 9 to 10 gives version 2, chain still verified, order link by search), `driver-contact`, `office-review`. |
| 5 | `/v/{token}` shows key data, hashes, chain status and the "verified digital copy" label; `scripts/tamper-demo.ts` makes verification fail; 20-way concurrent write test and real DB round-trip hash test pass; skeleton runs on the deployed Render (Frankfurt) URL | VERIFIED (see warning on deployed build age) | `app/(field)/v/[token]/page.tsx` runs `verifyRecord` on every view, shows head hash, version fingerprint, per-page sha256, entries checked, History, label via `lib/legal/labels.ts` (`messages/en/legal.json`: "Verified digital copy ... It is not an eCMR"); forbidden-phrase test `tests/unit/legal-labels.test.ts`. `lib/audit/chain.ts` verifies links, recomputed hashes, version dataHash, file sha256, and (CR-01) the record head, version fingerprints in events and captured page hashes; `lib/cmr/chain-loader.ts` reads in one RepeatableRead snapshot. `scripts/tamper-demo.ts` alters an event payload under `DISABLE TRIGGER USER` in one transaction, always re-enables, refuses non-local DB without `ALLOW_DEMO_RESET`; tests `tamper-demo.test.ts`, e2e `tamper.spec.ts`. `tests/integration/mutate-concurrency.test.ts` (20 parallel mutations: seq 1..21 / versions 1..20, valid chain), `mutate-roundtrip.test.ts` (unicode, floats, nulls via fresh client), `chain-anchors.test.ts` (truncation, deleted/rewritten version, replaced blob). `prisma/migrations/20261102183948_immutability` triggers on AuditEvent, CmrVersion, FileRef, Blob (UPDATE/DELETE/TRUNCATE; `immutability-triggers.test.ts`). Hosted: `GET https://cmr-flow.onrender.com/api/health` returned `{"ok":true,"db":true,"boss":true,"workers":true,"mode":"mock"}`; `/login` 200; `/inbox` unauthenticated 307 to `/login`; `/v/bogus` 200 (generic invalid-link page). `render.yaml` and `docs/PROGRESS.md` record Frankfurt web + Postgres 17. |
| 6 | Single mutation kernel: only `lib/cmr/service.ts` writes history rows, projection and storage; every write is one transaction with row lock, hash chain, outbox rows and jobs (FND-02, FR-T-02) | VERIFIED | `mutate()` takes `SELECT ... FOR UPDATE`, idempotency check under the lock, version + events + projection + webhook outbox + `boss.send(fromPrisma(tx))` in one `$transaction`; `at` generated once, hashed and stored as the same ISO string (`appendEventsTx`). `tests/unit/kernel-guard.test.ts` scans app/lib/scripts/prisma for forbidden writes (one exception noted under anti-patterns). pg-boss resolved only when the plan has jobs (WR-06, `mutate-no-boss.test.ts`). |
| 7 | Rules and data as data; legal honesty; no real personal data | VERIFIED | `data/ecmr-parties.json` (42 parties, checkedOn 2026-10-30, sources; Belgium only in `signedNotRatified`; Serbia inForceDate 2026-11-02), `data/eu-members.json` (checkedOn, sources), `data/route-rules-meta.json` (checkedOn 2026-11-02, 5 sources), `data/borders/ne_50m_admin_0_countries.geojson`. Fixtures are generated with invented companies. Wording only through `lib/legal/labels.ts`. |

**Score:** 7/7 truths verified

### Deferred Items

| # | Item | Addressed In | Evidence |
|---|------|-------------|----------|
| 1 | Printable capture QR codes (FR-B-01 text mentions QR codes; the printable page is FR-O-05) | Phase 2 | Phase 2 SC3 "printable A4 sheet of capture QR codes in four languages" |
| 2 | Live model accuracy and latency | Phase 4 | Phase 4 SC1 |
| 3 | Real-device matrix (old Android, iOS Safari 16) and threshold calibration | Phase 4 | Phase 4 SC2 / NFR-02 |

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `lib/cmr/service.ts` | `createCmr`, `mutate`, approval guard | VERIFIED | Substantive (458 lines), wired from capture route, pipeline, review, office edit, sweeper |
| `lib/audit/{canonical,hash,chain}.ts` | RFC 8785, hash chain, verifier | VERIFIED | Pure, unit-tested (`tests/unit/audit/*`), used by loader and verify page |
| `prisma/migrations/*immutability*` | DB triggers | VERIFIED | 4 tables x (row + truncate) triggers |
| `app/api/internal/captures/route.ts` | Upload endpoint | VERIFIED | zod, size caps, magic-byte validation, idempotent, attestation required |
| `components/field/*`, `lib/client/*` | Driver flow, quality gate, queue | VERIFIED | Wired in `CaptureShell`; e2e green per orchestrator |
| `lib/extraction/*` | Client interface, mock, OpenRouter, parser, pipeline | VERIFIED (live path unverified) | Mock path runs end to end; `openrouter.ts` covered by offline fixture tests only |
| `lib/jobs/*`, `instrumentation.ts` | pg-boss bootstrap, queues extract/route/webhook/email/sweep/contact-purge, sweeper with cap | VERIFIED | `startWorkers` via dynamic import, `globalThis` guard |
| `lib/validation/*` | Rules, match, compare, calibrate, evaluate | VERIFIED | 107+ unit tests (per PROGRESS); read `evaluate.ts` and `decide.ts` |
| `app/(office)/**`, `components/office/**` | Login, inbox, record page | VERIFIED | |
| `app/(field)/v/[token]`, `status/[token]` | Verify and status pages | VERIFIED | |
| `scripts/tamper-demo.ts`, `demo-reset.ts`, `smoke-deploy.ts`, `make-fixture-cmrs.ts`, `eval-extraction.ts`, `check-model.ts` | Demo and ops scripts | VERIFIED | all present, `pnpm` aliases in `package.json` |
| `render.yaml`, `docs/DEPLOY.md`, `.github/workflows/keepalive.yml`, `lib/mail/*` | Deploy artifacts | VERIFIED | Mailer not wired to any flow (by design, Phase 3) |
| `data/*.json`, `data/borders/*` | Rules data | VERIFIED | see truth 7 |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| Capture UI | Upload route | `lib/client/upload.ts` XHR with `x-capture-token` and attestation | WIRED | server answers replay with 200 |
| Upload route | Extraction | `createCmr` -> `boss.send(extract, fromPrisma(tx))` -> `extractHandler` -> `runExtraction` | WIRED | job commits with the record; sweeper recovers lost jobs |
| Extraction | Decision | `decideAfterExtraction` -> `decideInTx` inside `mutate()` | WIRED | same transaction and eventKey |
| Approve/reject/edit routes | Kernel | `defineRoute({auth:'office', csrf:true})` -> `review.ts` / `office-edit.ts` -> `mutate()` | WIRED | |
| Record page | Verifier | `verifyRecord` -> `loadChainInput` (head, events, versions, files) -> `verifyChain` | WIRED | CR-01 head and anchors included |
| Record page | Driver contact | event actor ref -> ActorProfile.deviceId -> DriverContact | WIRED | office-only loader |
| Status page | Reject reason / rescan | `loadCaptureStatus` -> `StatusCard` | WIRED | |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|---------------|--------|--------------------|--------|
| `RecordPage` FieldGrid | `data` | `cmrVersion.data` parsed with `cmrFieldsSchema`, written by `runExtraction` through `mutate()` | Yes (mock mode: fixture-derived values; live mode unverified) | FLOWING |
| `/v/[token]` | `verdict`, hashes, history | Postgres rows via `loadChainInput`, `loadHistory` | Yes | FLOWING |
| `DriverContact` block | `contact` | `DriverContact` table written by `POST /api/internal/driver-contact` | Yes | FLOWING |
| Inbox table | rows | `lib/office/inbox-query.ts` Prisma query on projection columns | Yes | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Hosted app is up with DB, pg-boss, workers | `curl https://cmr-flow.onrender.com/api/health` | `{"ok":true,"db":true,"boss":true,"workers":true,"mode":"mock"}` (first request timed out during cold start, second answered) | PASS |
| Office pages require a session | `curl -I /inbox` | 307 to `https://cmr-flow.onrender.com/login` | PASS |
| Unknown verify token leaks nothing | `curl /v/bogus` | 200 generic page | PASS |
| Test suites | not re-run (orchestrator: 674 tests, 45 e2e passed; running concurrently corrupts the shared DB) | n/a | SKIP |

### Probe Execution

No probes declared by the plans and no `scripts/*/tests/probe-*.sh` exist. Step 7c: SKIPPED (no probe-based verification).

### Requirements Coverage

All 40 Phase 1 IDs are claimed by at least one PLAN `requirements:` field (union of plans 01..12 checked) and match the 40 IDs mapped to Phase 1 in `REQUIREMENTS.md`. No orphaned Phase 1 requirement. FR-B-12 (v2) and FR-B-04b are stretch and not claimed.

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| FND-01 | 01-01 | Scaffold, tooling, all pnpm commands | SATISFIED | `package.json` scripts, `.github/workflows/ci.yml`, `.gitattributes`, `.env.example`, `app/manifest.ts` (service worker is Phase 4/NFR-03) |
| FND-02 | 01-04 | Single mutation kernel | SATISFIED | `mutate()`, `kernel-guard.test.ts` |
| FND-03 | 01-03 | Storage interface, bytea, exact bytes + sha256 | SATISFIED | `lib/storage/postgres.ts`, `createCmr` sha256 recompute, `create-cmr.test.ts` |
| FND-04 | 01-01, 01-07 | pg-boss bootstrap, queues, sweeper | SATISFIED | `instrumentation.ts`, `lib/jobs/*`, `sweeper.test.ts` |
| FND-05 | 01-05 | Data files with checkedOn and sources | SATISFIED | see truth 7 |
| FND-06 | 01-05 | Seed 10 orders, API key, users | SATISFIED | `prisma/seed.ts`, `seed-data/orders.ts`, `seed.test.ts` |
| FND-07 | 01-07 | Fixture generator and eval with false-signature rate | SATISFIED | `scripts/make-fixture-cmrs.ts`, `scripts/eval-extraction.ts`, `fixtures/eval-report.json` (mock) |
| FND-08 | 01-12 | Render deploy, render.yaml, keep-alive, reset | SATISFIED (see warning on build age; external pinger not set up, GitHub fallback present) | live health check, `render.yaml`, `keepalive.yml`, `demo-reset.ts` |
| FND-09 | 01-07 | ExtractionClient interface, mock, live, boot check | SATISFIED (live path never run) | `lib/extraction/*`, `bootcheck.ts`, `check-model.ts` |
| FR-T-01 | 01-02 | RFC 8785 canonical JSON, dataHash | SATISFIED | `lib/audit/canonical.ts` using `canonicalize` |
| FR-T-02 | 01-04 | appendEvent with lock, ms timestamps, 20-way test | SATISFIED | `appendEventsTx`, `mutate-concurrency.test.ts` |
| FR-T-03 | 01-02..04 | verifyChain rechecks events, versions, files | SATISFIED | `chain.ts` (plus CR-01 anchors) |
| FR-T-04 | 01-03, 01-04 | Public verify page | SATISFIED | `/v/[token]/page.tsx` |
| FR-T-05 | 01-02 | Triggers reject UPDATE/DELETE/TRUNCATE | SATISFIED | migration + 12-case test |
| FR-T-06 | 01-04 | Tamper demo | SATISFIED | `scripts/tamper-demo.ts`, e2e |
| FR-B-01 | 01-03, 01-06 | `/s/{token}` flow without login | SATISFIED (printable QR sheet deferred to FR-O-05, Phase 2) | |
| FR-B-02 | 01-06 | Language, name, deviceId, breadcrumbs, no-scroll | SATISFIED | `LanguageNameStep`, `Breadcrumbs`, e2e no-scroll |
| FR-B-03 | 01-06 | Moment buttons, delivery default | SATISFIED | `MomentStep`, `asMoment` default |
| FR-B-04 | 01-06 | `<input capture="environment">` | SATISFIED | `PagesStep.tsx` |
| FR-B-05 | 01-06 | 1-4 pages, reorder, undo, retake | SATISFIED | `PagesStep`/`PagesScreen` |
| FR-B-06 | 01-06 | Quality check with strict gate, photo check, signature tick | SATISFIED (thresholds uncalibrated) | `quality-gate.ts`, `attestation.ts` |
| FR-B-07 | 01-06 | EXIF, 2400 px, JPEG 0.85 | SATISFIED | `lib/client/preprocess.ts`, e2e rotated photo test |
| FR-B-08 | 01-06 | IndexedDB queue, idempotent | SATISFIED | `queue.ts`, `capture-offline.spec.ts` |
| FR-B-09 | 01-03 | Capture endpoint, `captured` event with attestation | SATISFIED | route + `service.ts` |
| FR-B-10 | 01-07 | Extraction worker, tool call | SATISFIED (mock verified, live unverified) | `openrouter.ts` `buildRequestBody` |
| FR-B-11 | 01-07 | Raw output, model, usage, latency stored | SATISFIED | `pipeline.ts` projection + `extracted` event |
| FR-B-13 | 01-05 | Validation lowers confidence | SATISFIED | `lib/validation/rules.ts`, `calibrate.ts` |
| FR-B-14 | 01-08 | Order matching | SATISFIED | `match.ts`, `decide.ts` |
| FR-B-15 | 01-08 | Compare with order | SATISFIED | `compare.ts` |
| FR-B-16 | 01-07, 01-11 | Receipt after Send, status page | SATISFIED | `DoneStep`, `/status/[token]` |
| FR-B-17 | 01-11 | Retired (key fields checked in back office) | SATISFIED (retired) | no confirm route in code |
| FR-B-18 | 01-11 | Done screen, receipt, QR, contact | SATISFIED | `DoneStep`, `ContactSheet` |
| FR-B-19 | 01-08, 01-11 | POD_INCOMPLETE from document evidence | SATISFIED | `evaluate.ts` |
| FR-B-20 | 01-08 | Always human approval | SATISFIED | kernel guard + test |
| FR-O-01 | 01-09 | Login with env users and roles | SATISFIED | `lib/auth/*`, seed |
| FR-O-02 | 01-09 | Inbox with filters, default Needs review | SATISFIED | `inbox-query.ts` |
| FR-O-03 | 01-09, 01-10 | Detail page | SATISFIED | record page |
| FR-X-03 | 01-05, 01-08 | documentType guard, NOT_A_CMR | SATISFIED | `evaluate.ts` |
| FR-X-04 | 01-08 | Duplicate detection | SATISFIED | `decide.ts` (sha256, order + moment) |
| FR-X-06 | 01-09, 01-11 | Status page reject reason and re-scan | SATISFIED | `StatusCard`, e2e |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| `lib/jobs/handlers/sweep.ts` | 28 | Raw `UPDATE "CmrRecord" SET meta = ...` outside the kernel | Info | Writes only the mutable `meta.sweeps` counter (not hashed, not a projection column). `tests/unit/kernel-guard.test.ts` regex only matches Prisma client calls, so raw SQL is a blind spot of the FND-02 guard. No integrity impact today. |
| `lib/cmr/service.ts` | 105-110 | `isRetryable` also matches error text containing 23505/40001/40P01 | Info | IN-05, open by decision |
| `lib/cmr/actors.ts` | 14-16 | Unescaped `\|` in `actorIdentityKey` | Info | IN-02, open by decision; also the binding used by the driver-contact endpoint |
| `lib/cmr/history.ts` | 27-62 | Actor names shown to any VIEW-token holder | Info | IN-01, open by decision |
| `lib/cmr/capture-status.ts` | 80 | `rescanUrl` embeds the capture-link token | Info | IN-04, open by decision |
| `lib/client/upload.ts` | 13-19 | Final 4xx incl. `HASH_MISMATCH` treated as rejected | Info | IN-08, open by decision |
| `docs/PROGRESS.md` | 16, 24 | Still says Render deploy and real-phone walkthrough "pending (human steps)" | Warning (docs) | Contradicts 01-12-SUMMARY and ROADMAP (walkthrough done). Stale text only. |
| `.planning/ROADMAP.md` | 12, 130 | Phase 1 checkbox `[ ]` and progress row "formal verification pending" | Info | To be updated by the orchestrator after this verification |

No TBD/FIXME/XXX/TODO markers in app, lib, components, scripts, prisma, tests, messages or deploy files. The one "placeholder" grep hit is a legitimate input `placeholder` attribute.

### Human Verification Required

See the `human_verification` frontmatter. In priority order:

1. **Push and redeploy the 13 unpushed commits, re-run the hosted smoke check.** Remote `origin/main` is `0deee78` (2026-11-04, driver contact). Local `HEAD` is `cdccdec`, 13 commits ahead, including CR-01 (verifier ties history to the record head, versions and files), CR-02 (approval reopened on change), WR-01 to WR-08 and the docs updates. Render deploys `main`, so the live service runs the pre-review build: the hosted `/v` page uses the weaker verifier, the capture endpoint does not yet require `x-capture-token`, and its login throttle trusts the first forwarded hop. The phone client of the hosted build matches its own server, so nothing is broken, but the hosted instance is not the code that was verified here. No new Prisma migration is in the 13 commits (latest migration is `20261104125709_driver_contact`, already deployed), so a push is low risk. After deploy, run `scripts/smoke-deploy.ts` (it sends the new header) and open `/v/{token}` of the new record.
2. Real-phone confirmation of the final flow, old Android / iOS Safari 16 / WebKit, live OpenRouter run, threshold calibration, German copy, keep-alive pinger: all accepted limits, listed so they stay visible.

### Gaps Summary

No code-level gaps. Every ROADMAP success criterion is backed by implemented, wired code that reads real data, by unit, integration and e2e tests (as reported by the orchestrator) and, for criterion 5, by a live health check of the hosted Frankfurt service. The older plan behaviours (phone confirm screen, auto-approval, processing wait) are correctly absent from the code and are not gaps.

Items that keep the status at human_needed rather than passed:
- The hosted build predates the review fixes (push and redeploy pending).
- Real-device, live-model and calibration checks that only a human with devices and keys can do (accepted limits, owned by Phase 4).

Housekeeping for the orchestrator: update `docs/PROGRESS.md` (items 01-12 and "Real-phone walkthrough") and the ROADMAP Phase 1 checkbox and progress row once the redeploy is confirmed. Open review items IN-01 to IN-09 are untouched by decision; none blocks a success criterion. Consider a follow-up to make the kernel guard also catch raw SQL writes to `CmrRecord` (sweeper counter).

---

_Verified: 2026-11-09_
_Verifier: Claude (gsd-verifier)_
