# Roadmap: CMR Flow

## Overview

Deliver a demo-ready CMR digitalization prototype for DSV in about two weeks. The roadmap follows demo value: first a deployed walking skeleton of the main scenario (photo of a signed paper CMR becomes a checked, order-matched, hash-chained record, reviewed in a minimal back office), then the rest of the office, the route checker and the external API on the same mutation kernel, then live-model tuning, hardening and the pitch demo script (Module B scope), and finally Module A (digital CMR creation and delivery signing). Module A is not part of the pitch, so Phases 3 and 4 were swapped on 2026-11-17 (no technical dependency between them). Development runs in `EXTRACTION_MODE=mock` until the OpenRouter key arrives.

**Granularity:** coarse (4 phases, about 1 plan each). Phases 1 and 2 stay separate on purpose.
**Mode:** MVP (vertical slices; each phase leaves a working, demonstrable product).

## Phases

- [x] **Phase 1: Kernel and Module B walking skeleton (deployed)** - Scaffold, mutation kernel, hash-chained audit, extraction pipeline in mock mode, field capture PWA, minimal back office, verify page, deployed to Render
- [x] **Phase 2: Office completeness, route checker and external API** - Pure route rules engine with ORS/fixture providers, orders/QR/KPI office pages, REST API v1, API keys, signed webhooks, OpenAPI
- [ ] **Phase 3: Live extraction, hardening and demo (pitch scope, Module B)** - Live OpenRouter tuning with eval table, PWA/offline polish for `/s/*`, i18n completion, security and privacy, Playwright suite (4 scenarios), final deploy and demo reset
- [ ] **Phase 4: Module A, create and deliver a digital CMR (after the pitch)** - Pre-fill from order, driver stepper with signatures, issue, PDF with QR, share by QR/email/print, consignee signing at delivery, plus the Module A parts deferred from Phase 3 (`/c/*` offline shell, e2e scenarios 3 and 4, demo step 4)

## Phase Details

### Phase 1: Kernel and Module B walking skeleton (deployed)

**Goal**: A driver, dock worker or consignee staff member can photograph a signed paper CMR without logging in, and DSV staff see a checked, order-matched, integrity-verifiable record in a minimal back office, running on a deployed Render URL.
**Mode:** mvp
**Depends on**: Nothing (first phase)
**Requirements**: FND-01, FND-02, FND-03, FND-04, FND-05, FND-06, FND-07, FND-08, FND-09, FR-T-01, FR-T-02, FR-T-03, FR-T-04, FR-T-05, FR-T-06, FR-B-01, FR-B-02, FR-B-03, FR-B-04, FR-B-05, FR-B-06, FR-B-07, FR-B-08, FR-B-09, FR-B-10, FR-B-11, FR-B-13, FR-B-14, FR-B-15, FR-B-16, FR-B-17, FR-B-18, FR-B-19, FR-B-20, FR-O-01, FR-O-02, FR-O-03, FR-X-03, FR-X-04, FR-X-06
**Success Criteria** (what must be TRUE):

  1. On a phone, a user opens `/s/{captureToken}` with no login, picks a language and capture moment, photographs 1-4 pages (a strict quality gate makes Retake the primary action; keeping a failed photo takes two logged steps), checks each photo on its own screen (the whole photo, zoomable with pinch or buttons, the quality requirements and one tick), then sees the pages (reorder, retake or remove a page, add another) and ticks the signature before Send, and receives a receipt number and verify QR right after Send, without waiting for the reading. Breadcrumbs (Name, Type, Photo, Send) show where the driver is and lead back to finished steps; no driver screen needs scrolling; a phone without a saved contact is asked once for a mobile number or email (typed twice, changeable from the header menu) so the office can reach the driver. If offline, the capture is queued and uploaded exactly once when the signal returns.
  2. Within about a minute of upload, the mock-mode extraction (OpenRouter-shaped responses from fixtures) produces a record with per-field confidence, order match (matched / suggested / unmatched) and flags; the office sees amber low-confidence fields, and a delivery without a detected box-24 signature carries the blocking flag POD_INCOMPLETE.
  3. Every read record lands in the "Needs review" inbox and is approved only by a clerk; flags for reservations, mismatches, non-CMR photos and duplicates are shown; a rejected capture shows its reason and a re-scan option on the driver status page.
  4. A clerk logs in, opens a record, sees the images, colour-coded fields, order match panel, versions and audit trail, the driver's confirmation (readable photo, signed) and the driver's contact with call, WhatsApp and email links, edits a field (creating a new version) and approves or rejects it.
  5. `/v/{token}` shows key data, hashes, chain status and the correct "verified digital copy" label, and `scripts/tamper-demo.ts` makes the verification fail; the 20-way concurrent write test and a real DB round-trip hash test pass, and the whole skeleton runs on the deployed Render (Frankfurt) URL.

**Plans:** 12/12 plans executed

After the plans, four quick tasks reshaped the driver flow from real-phone walkthroughs; the built behaviour is described in `docs/SPEC.md` 24.4 to 24.8: 261103-r7w (no wait after Send, strict quality gate, always human approval), 261104-3as (driver confirms readable and signed), 261104-4x3 (click-through screens without scrolling), 261104-j72 (driver contact after Send). Where a plan below describes the older behaviour (phone confirm screen, auto-approval, processing wait), the SPEC amendment wins.

Plans:
**Wave 1**

- [x] 01-01-PLAN.md — Machine prep, scaffold, pinned deps, runtime spike (Next 16 + Prisma 7 + pg-boss in instrumentation)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 01-02-PLAN.md — Failing skeleton e2e, pure hash chain, full Phase 1 schema + immutability triggers

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 01-03-PLAN.md — Storage, createCmr kernel, capture endpoint, thin capture page, verify page (skeleton green)

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 01-04-PLAN.md — mutate() kernel, 20-way and round-trip tests, guard test, verify history, tamper demo
- [x] 01-05-PLAN.md — §8 field schema, registry, wire mapper, field validators, data files, seed
- [x] 01-06-PLAN.md — Field capture flow: language/name, moment, pages, quality check, preprocessing, offline queue

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 01-07-PLAN.md — Extraction: client (mock/live/boot check), parser, worker pipeline, sweeper, status API, fixtures, eval
- [x] 01-09-PLAN.md — Office login, review inbox, record page with approve/reject

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 01-08-PLAN.md — Matching, comparison, flags, duplicates, wired into the kernel (approval made human-only later, SPEC 24.4)

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 01-10-PLAN.md — Office field grid with edits, order panel, Flags/Versions/Audit tabs
- [x] 01-11-PLAN.md — Processing, confirm, POD hint, done QR, driver status page; e2e scenarios 1 and 2 (processing, confirm and POD hint screens retired, SPEC 24.4)

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 01-12-PLAN.md — Render Free deploy (Frankfurt), keep-alive, demo reset, Mailer, hosted smoke + phone check (deployed at https://cmr-flow.onrender.com, hosted smoke and real-phone walkthrough passed)

**UI hint**: yes

### Phase 2: Office completeness, route checker and external API

**Goal**: DSV staff can see whether a trip can run on the digital CMR alone, manage capture QR codes and watch KPIs, and DSV IT systems can pull records and receive signed events through the REST API.
**Mode:** mvp
**Depends on**: Phase 1
**Requirements**: FR-R-01, FR-R-02, FR-R-03, FR-R-04, FR-R-06, FR-R-07, FR-R-08, FR-O-05, FR-O-06, FR-API-01, FR-API-02, FR-API-03, FR-API-04, FR-X-02
**Success Criteria** (what must be TRUE):

  1. For each of the 10 seeded orders the route checker returns the expected verdict for the transport date (including the Serbia 2026-11-02 date case), lists countries crossed from the real HGV route (live ORS or recorded fixture), and always shows "Advisory, not legal advice" with the rules data date.
  2. A back-office user can edit the transit country list, the override is audited, and the verdict is recomputed; `POST /api/v1/route-check` returns the same result statelessly.
  3. A clerk can open a printable A4 sheet of capture QR codes in four languages and see a KPI header with records today, median minutes from capture to approval and open reviews by flag.
  4. A client with a Bearer API key reads orders, CMRs, versions, files, events and verification via `/api/v1`, approves or rejects a record, and gets consistent error shapes; the OpenAPI 3.1 document is served at `/api/v1/openapi.json` with docs at `/api-docs`.
  5. A registered webhook receives HMAC-signed `cmr.approved` / `cmr.needs_review` events with order-level `podStatus`, `dsvOrderId`, `origin`, `captureMoment` and `podComplete`; failed deliveries retry on the app schedule and every attempt appears in the delivery log.

**Plans:** 17/17 plans executed

Plans:
**Wave 1**

- [x] 02-01-PLAN.md — Package legitimacy gate, ORS/route env settings, one Phase 2 schema migration, SPEC 24.11 decisions

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 02-02-PLAN.md — Pure route engine: evaluateRoute (R1-R7, F1-F4), 1 km sampler, per-part border index, advisory legal key
- [x] 02-03-PLAN.md — Kernel: Order.podStatus recompute with Order row lock, enriched webhook payload, route projection fields
- [x] 02-04-PLAN.md — KPI header with 30 s refresh, Berlin-day and median functions, route verdict chip in the inbox

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 02-05-PLAN.md — Route pipeline: ORS client, caches, fixture provider, provider chain, checkRoute orchestrator
- [x] 02-06-PLAN.md — Webhook events captured, extracted, flagged through the kernel
- [x] 02-07-PLAN.md — Webhook dispatcher: HMAC signing, SSRF guard, retry schedule, attempt log, sweep, queue wiring
- [x] 02-08-PLAN.md — API core: Bearer key auth, rate limits, allow-list serializers, seven read endpoints, seed key helpers

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 02-09-PLAN.md — Route recorder: stored check, route queue job after extraction, order link and order-changing edit, audited transit override, office route endpoint
- [x] 02-10-PLAN.md — Record script and ORS-key checkpoint, recorded fixtures, 10 seeded verdicts against real routes (autonomous: false)
- [x] 02-11-PLAN.md — API write side: approve/reject as api_client, orders upsert, stateless route-check, 501 stubs, webhook subscriptions
- [x] 02-12-PLAN.md — Capture-link service, admin create and revoke routes, revoke-aware capture endpoints

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 02-13-PLAN.md — OpenAPI 3.1 from zod, /api/v1/openapi.json, /api-docs with bundled Scalar
- [x] 02-17-PLAN.md — Capture QR codes page, one-page A4 sheet in four languages, sidebar and print styles, record capture point

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 02-14-PLAN.md — Admin integrations page: API keys, webhooks, delivery log with every attempt
- [x] 02-15-PLAN.md — Route check tab: verdict, reasons, advisory text, transit override UI

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 02-16-PLAN.md — API and ops docs, e2e API spec, full gate and visual check (autonomous: false)

**UI hint**: yes

### Phase 3: Live extraction, hardening and demo (pitch scope, Module B)

**Goal**: The prototype works with the real vision model on real phones, meets the performance, accessibility, security and privacy bars for the Module B flow, and the pitch demo script (SPEC §21 without the Module A step) runs reliably from a resettable deployed instance.
**Mode:** mvp
**Depends on**: Phase 2
**Requirements**: NFR-01, NFR-02, NFR-03 (`/s/*` only), NFR-04, NFR-05, NFR-06, NFR-07, NFR-08, NFR-09 (4 scenarios)
**Scope note**: Phases 3 and 4 were swapped on 2026-11-17 because Module A is not part of the pitch. Module A parts of these requirements move to Phase 4: the offline shell for `/c/*` (NFR-03) and e2e scenarios 3 (Module A full flow) and 4 (route banner on the driver link) of SPEC §20 (NFR-09).
**Success Criteria** (what must be TRUE):

  1. With a live free OpenRouter model, `pnpm eval:extract` prints a per-field accuracy and false-signature table over typed, handwritten and negative fixtures; median capture-to-extracted (target under 30 s, p95 under 60 s for a 2-page CMR) is measured and reported honestly against NFR-01, not a hard gate (D-08), and each record logs its extraction latency.
  2. The driver pages load as a PWA on Chrome Android (2021+) and iOS Safari 16+, camera capture works on both real devices, the app shell is available offline for `/s/*` while token pages are never cached, and the Lighthouse mobile score is measured on the deployed URL and reported (target 80, not a hard gate, D-12).
  3. All field screens meet 48 px touch targets, 18 px base font and WCAG AA with one primary action per screen; EN and DE are complete, NL and PL cover the driver-facing screens and are machine-translated without a native-speaker check (D-09, D-10), and a forbidden-phrase test fails the build if any legal over-claim appears.
  4. Tokens expire, uploads and API calls are rate- and size-limited, CSP and security headers are on, API keys are hashed, and `docs/PRIVACY.md` states EU hosting, geo consent, retention and the OpenRouter data policy.
  5. CI runs lint, typecheck, unit tests and four Playwright e2e scenarios (SPEC §20 nos. 1, 2, 5, 6) green, and the demo reset script restores the deployed Frankfurt instance to a clean seeded state so the pitch demo (SPEC §21 steps 1-3, 5, 6) can be run end to end.

**Plans:** 9/13 plans executed

Schedule: first test run 2026-12-02, final presentation 2026-12-09 (D-13). The live model comparison (50 free requests per day, at least two days), the phone photos, the real-device checks, the Render environment and the database recreation must be finished before 2026-12-02; no eval calls on 2026-12-01 and 2026-12-02. Plans marked (autonomous: false) need your phones, the OpenRouter account, the Render dashboard or a human check. Plan 03-11 (live eval) is calendar-critical and may start as soon as 03-02, 03-05, 03-07 and 03-09 are done, independent of wave order and of 03-06 and 03-08; start it early rather than waiting for wave 5. Free model cap: 50 calls per UTC day for the whole account, resetting at 00:00 UTC; the local ledger sees eval-script calls and pings only, so hosted live captures (at most 15, on 2026-12-01 and, under a ledger condition, 2026-11-30) must not share a UTC day with eval calls.

Plans:
**Wave 1**

- [x] 03-01-PLAN.md — Human-verify gate for new packages (serwist, @serwist/turbopack 9.5.13, @axe-core/playwright 4.14.0, esbuild), install, WebKit browser, env settings (timeout, reasoning, debug, link lifetimes) (autonomous: false)
- [x] 03-02-PLAN.md — Phone photos of printed invented CMRs from Android and iPhone, prepare script, blur and brightness calibration, DEVICES.md start (autonomous: false)
- [x] 03-03-PLAN.md — NL and PL driver-screen translation (machine-translated, no human check), parity and plural tests, NL and PL forbidden phrases, field-nl and field-pl specs

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 03-04-PLAN.md — Security headers and no-nonce CSP, rate limits on public GET lookups (separate status-poll bucket), non-null link expiry defaults, PRIVACY.md update, no-geolocation test
- [x] 03-05-PLAN.md — Free-model live client: error classes, timeout and reasoning settings, content-JSON salvage, bounded retry layers, latency logs, check:model --ping

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 03-06-PLAN.md — Scoped service worker for /s/* (token-free shell, explicit strategies), manifest and icons, offline e2e, decision point if the shell fails (autonomous: false)
- [x] 03-07-PLAN.md — Replay extraction client (recorded real-model responses), recordings library, EXTRACTION_MODE=replay, runtime fallback

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 03-08-PLAN.md — axe and size assertions on every driver screen, text-sm fixes, iPhone WebKit subset and named scenario step in CI
- [x] 03-09-PLAN.md — Eval script rework: ledger under the 50 per day cap (also counts check:model --ping), resume, record, data-driven safety gate (fixtures/eval-gate.json), per-model reports, latency report

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 03-10-PLAN.md — Admin demo reset core: shared reset library, pre-processed replay records, admin-only endpoint, office page and sidebar entry (EN and DE), tests and e2e
- [ ] 03-11-PLAN.md — Live eval of three free models over two or more days, safety gate (false signatures on all negatives, order reference on the five typed fixtures), model lock, committed recordings and EVAL.md (autonomous: false)
- [ ] 03-13-PLAN.md — Deployment config and documents: render.yaml and DEPLOY.md rewrite, DB recreation runbook, DEMO.md pitch script, SPEC amendments (21, 15, 24.14), CLAUDE.md fixed decisions for replay mode and free non-Anthropic model

**Wave 6** *(blocked on Wave 5 completion)*

- [ ] 03-12-PLAN.md (depends on 03-10, 03-11, 03-13) — Hosted deploy with the live model on a recreated database, smoke live variant, Lighthouse, real-device checklist, latency report, documents (autonomous: false)

**UI hint**: yes

### Phase 4: Module A, create and deliver a digital CMR (after the pitch)

**Goal**: A DSV clerk can create a digital CMR (eCMR-ready) from an order, the driver completes and signs it at pickup on a phone, shares it, and the consignee signs at delivery, ending in an auto-processed proof of delivery.
**Mode:** mvp
**Depends on**: Phase 3
**Requirements**: FR-A-01, FR-A-02, FR-A-03, FR-A-04, FR-A-05, FR-A-06, FR-A-08, FR-P-01, FR-P-02, FR-O-04, FR-X-01, FR-X-05, FR-X-07, plus the deferred Module A parts of NFR-03 (`/c/*` offline shell) and NFR-09 (e2e scenarios 3 and 4)
**Success Criteria** (what must be TRUE):

  1. A clerk opens the orders page, creates a pre-filled CMR draft for order 100001 or 100002 (or via API), and shares a driver link by QR, copy, email or SMS.
  2. The driver opens `/c/{token}` with no login, sees the route banner (red `PRINT_REQUIRED` box with print flow for 100001, green for 100002), steps through guided pickup, signs, and issues the CMR as a "digital CMR (eCMR-ready)".
  3. After issue, the CMR is shareable as QR, emailed PDF plus link, or printed/downloaded; the A4 PDF follows the IRU 2007 grid, renders Polish/German characters, and carries the hashes and verify QR in its footer.
  4. At delivery the consignee completes box 24 on the driver's phone or their own link; the record is processed automatically, the final signed PDF is emailed and storable on the device, and every post-issue change creates a new version.
  5. Scanning a re-photographed printed Module A CMR links back to the existing digital record by `publicId`, paper-origin records get a PDF cover page with the original images, and an issued CMR can be voided with an audited reason.
  6. The app shell for `/c/*` is available offline (token pages never cached), the Playwright suite includes scenarios 3 and 4 of SPEC §20 green, and the full SPEC §21 demo including step 4 runs end to end.

**Plans**: TBD
**UI hint**: yes

## Progress

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Kernel and Module B walking skeleton (deployed) | 12/12 | Complete | 2026-11-10 |
| 2. Office completeness, route checker and external API | 17/17 | Complete | 2026-11-17 |
| 3. Live extraction, hardening and demo (pitch scope, Module B) | 10/13 | In progress | - |
| 4. Module A, create and deliver a digital CMR (after the pitch) | 0/1 | Not started | - |
