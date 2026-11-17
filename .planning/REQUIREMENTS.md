# Requirements: CMR Flow

**Defined:** 2026-11-02
**Core Value:** A signed paper or digital CMR after delivery (POD, box 24) becomes a checked, order-matched digital record within a minute of DSV first touching it, with no manual typing in the back office.

Requirement IDs are the stable IDs from `docs/SPEC.md` (referenced in commits and tests); full wording, rules and tables live there, plus the amendments in SPEC §24. This file is the checklist the roadmap maps onto.

## v1 Requirements

### Foundation (FND)
- [x] **FND-01**: Repo scaffold: Next.js App Router, TS strict, Tailwind PWA, Prisma 7.10.1 + Postgres (Docker Compose), pg-boss, next-intl skeleton, ESLint/Prettier, Vitest, Playwright, CI, `.env.example`, `.gitattributes`, `docs/PROGRESS.md`, all `pnpm` commands from CLAUDE.md
- [x] **FND-02**: Single mutation kernel (`mutate()`) is the only writer of versions, audit events, projection columns, webhook delivery rows and jobs, in one transaction (SPEC §24.1)
- [x] **FND-03**: `Storage` interface with Postgres `bytea` implementation; originals stored as exact received bytes with sha256 (NFR-06 reworded)
- [x] **FND-04**: pg-boss worker bootstrap via `instrumentation.ts` (nodejs only, `globalThis` singleton), queues `extract`, `route`, `webhook`, `email`, short job expiry, stuck-`PROCESSING` sweeper
- [x] **FND-05**: Data files `data/ecmr-parties.json`, `eu-members.json`, `route-rules-meta.json`, Natural Earth borders, each with `checkedOn` and sources
- [x] **FND-06**: Seed of the 10 mock DSV orders (SPEC §19), an API key and back-office users
- [x] **FND-07**: Fixture generator (`scripts/make-fixture-cmrs.ts`) and `pnpm eval:extract` with per-field accuracy and false-signature rate
- [x] **FND-08**: Deployment to Render (Frankfurt), `render.yaml`, walking-skeleton deploy at the end of Phase 1, keep-alive for free tier (GitHub workflow fallback; an external pinger such as UptimeRobot is optional and not set up), demo data reset script. Live at https://cmr-flow.onrender.com, hosted smoke check passes
- [x] **FND-09**: `ExtractionClient` interface with `EXTRACTION_MODE=mock` (OpenRouter-shaped responses from `*.expected.json`) and live OpenRouter client (model, tool-choice mode from env, boot-time model check)

### Trust and audit (T)
- [x] **FR-T-01**: Canonical JSON (RFC 8785) and `dataHash = sha256(canonical(data))`
- [x] **FR-T-02**: `appendEvent` with parent-row lock, app-generated ms timestamps, hash over `{v, cmrId, seq, type, actor, payload, at, prevHash}`; 20-way concurrency test
- [x] **FR-T-03**: `verifyChain` rechecks event hashes, version `dataHash` and file sha256
- [x] **FR-T-04**: Public verify page `/v/{token}` with key data, hashes, chain status and the correct legal label
- [x] **FR-T-05**: DB triggers reject UPDATE/DELETE/TRUNCATE on `AuditEvent`, `CmrVersion`, `FileRef`
- [x] **FR-T-06**: `scripts/tamper-demo.ts` modifies an event so `/verify` fails

### Module B: digitize a paper CMR (B)
- [x] **FR-B-01**: `/s/{captureToken}` scan flow without login; capture QR codes
- [x] **FR-B-02**: Language pick and one-time name, `deviceId`; breadcrumbs (Name, Type, Photo, Send) with a way back to finished steps; every driver screen fits the viewport without scrolling and keeps the primary button at the same place (SPEC 24.6, 24.7)
- [x] **FR-B-03**: Capture-moment buttons (delivery default)
- [x] **FR-B-04**: Baseline `<input capture="environment">` capture
- [x] **FR-B-05**: 1-4 pages, reorder, delete with undo, retake a single page (the new photo replaces it)
- [x] **FR-B-06**: Client quality check (blur, light, size) with Retake / Send anyway (two steps, logged); then a photo check per photo (the whole photo, zoomable with pinch or +/- buttons, four quality requirements as bullets, one tick) and a pages and signature screen (one signature tick) before Send. The driver is responsible for a readable, complete, signed document, not for what the extraction reads (SPEC 24.5 to 24.7). Thresholds are still uncalibrated on real photos (live tuning, now Phase 3)
- [x] **FR-B-07**: Client preprocessing: EXIF orientation, resize ≤ 2400 px, JPEG 0.85
- [x] **FR-B-08**: Offline queue in IndexedDB with retry on open / `online` / backoff, idempotent via `captureKey`
- [x] **FR-B-09**: `POST /api/internal/captures` stores files, creates record, audit event `captured` (with the driver's attestation: readable photo, signed, moment, time; required, 400 otherwise), enqueues `extract`, returns receipt
- [x] **FR-B-10**: Extraction worker via OpenRouter with tool-call schema and the prompt rules
- [x] **FR-B-11**: Raw output, model id, usage and latency stored; version 1 and event `extracted`
- [x] **FR-B-13**: Field validation rules lower confidence
- [x] **FR-B-14**: Order matching (exact ref, then scored candidates MATCHED / SUGGESTED / UNMATCHED)
- [x] **FR-B-15**: Compare extracted data with matched order, mismatches become issues
- [x] **FR-B-16**: Receipt right after Send (Send is enabled only after every page was confirmed and the signature box is ticked); status page polls
- [x] **FR-B-17**: Retired 2026-11-03: key fields checked in the back office (no phone confirm)
- [x] **FR-B-18**: Done screen with receipt number and verify QR; the driver's confirmation is recorded with the capture. A phone without a saved contact is asked once for a mobile number or an email (typed twice, saved on the phone and on the server, changeable from the header menu, kept outside the audit log and deleted after `CONTACT_RETENTION_DAYS`, default 90; SPEC 24.8)
- [x] **FR-B-19**: POD_INCOMPLETE from document evidence; the driver's signed confirmation is recorded but never counts as evidence
- [x] **FR-B-20**: Always human approval; webhooks `cmr.needs_review` on read, `cmr.approved` only on a clerk decision (SPEC §24.4)

### Module A: create a digital CMR (A, P)
- [ ] **FR-A-01**: Draft pre-filled from order (office UI or API), route check enqueued
- [ ] **FR-A-02**: `DRIVER_EDIT` share link with QR / copy / mailto / sms
- [ ] **FR-A-03**: Driver screen `/c/{token}`: route banner, paper-grid status view, guided pickup stepper, issue
- [ ] **FR-A-04**: `PRINT_REQUIRED` red box with print flow and `PAPER_ORIGINAL_REQUIRED` flag
- [ ] **FR-A-05**: Share after issue: QR, email (PDF + link), print / download
- [ ] **FR-A-06**: Delivery: consignee completes box 24 on driver phone or own link, then auto-processing
- [ ] **FR-A-08**: Every change after issue creates a new version
- [ ] **FR-P-01**: A4 CMR PDF following the IRU 2007 grid, embedded Unicode font, footer with hashes and QR
- [ ] **FR-P-02**: Paper-origin PDF cover page plus original images

### Route checker (R)
- [x] **FR-R-01**: Geocode with ORS, cached; fallback to `countries_only`
- [x] **FR-R-02**: HGV route via ORS, cached; recorded/fixture provider as fallback
- [x] **FR-R-03**: Countries crossed from Natural Earth (`ISO_A2_EH`, per-part bbox, single-pass sampler)
- [x] **FR-R-04**: Editable transit list, audited override, recomputed verdict
- [x] **FR-R-06**: UI always shows "Advisory, not legal advice" and data date
- [x] **FR-R-07**: `POST /api/v1/route-check` stateless
- [x] **FR-R-08**: Pure rules engine `evaluateRoute` with rules R1-R7, F1-F4, transport-date string logic, fail-closed on unknown countries; all 10 seeded verdicts and Serbia date case as unit tests (SPEC §11.3, §19)

### Back office (O)
- [x] **FR-O-01**: Login with env-defined users and roles (`clerk`, `admin`)
- [x] **FR-O-02**: Inbox table with filters and default "Needs review"
- [x] **FR-O-03**: Detail page: images/PDF (pan/zoom), fields with confidence colors, inline edit, order match panel, driver confirmation and driver contact (call, WhatsApp, email links), tabs, approve/reject
- [ ] **FR-O-04**: Orders page with create-CMR action and linked CMRs
- [x] **FR-O-05**: Capture QR codes page with printable A4 sheet in 4 languages
- [x] **FR-O-06**: KPI header (records today, median minutes from capture to approval, open reviews by flag)

### External API and webhooks (API)
- [x] **FR-API-01**: `/api/v1` JSON, Bearer API keys (hashed), consistent error shape
- [x] **FR-API-02**: Endpoints for orders, cmrs, versions, files, pdf, events, verify, approve, reject, route-check, webhooks (`POST /cmrs` and `GET /cmrs/{id}/pdf` answer 501 until Phase 4 (Module A), decision D-22)
- [x] **FR-API-03**: Signed webhooks (HMAC), app-controlled retry schedule, delivery log
- [x] **FR-API-04**: OpenAPI 3.1 generated from zod at `/api/v1/openapi.json` with docs UI at `/api-docs`

### Gap fixes from research (X)
- [ ] **FR-X-01**: Re-scanned printed Module A CMR links to its digital record by printed `publicId`
- [x] **FR-X-02**: Order-level `podStatus` and richer webhook payload (`dsvOrderId`, `origin`, `captureMoment`, `podComplete`)
- [x] **FR-X-03**: `documentType` guard and `NOT_A_CMR` flag
- [x] **FR-X-04**: Duplicate detection (sha256, order + moment)
- [ ] **FR-X-05**: Void of issued digital CMR
- [x] **FR-X-06**: Driver status page shows rejection reason and re-scan
- [ ] **FR-X-07**: Final signed PDF emailed after delivery and storable on device

### Non-functional (NFR)
- [ ] **NFR-01**: Median capture-to-extracted < 30 s, p95 < 60 s (2 pages), measured and reported; driver pages Lighthouse mobile score measured on the deployed URL and reported, target ≥ 80, not a hard gate (Phase 3 D-08, D-12, 2026-11-17)
- [ ] **NFR-02**: Chrome Android ≥ 2021 devices and iOS Safari 16+, camera tested on both
- [ ] **NFR-03**: Service worker caches app shell for `/s/*` and `/c/*`; token pages never cached; captures queued offline (Phase 3: `/s/*`; the `/c/*` part moves to Phase 4 with Module A, swap of 2026-11-17)
- [ ] **NFR-04**: Touch targets ≥ 48 px, 18 px base font, WCAG AA, one primary action per screen
- [x] **NFR-05**: next-intl with EN and DE complete everywhere; NL and PL cover the driver-facing screens only (capture flow, arrival, status, verify, QR sheet), machine-translated by Claude and not reviewed by a native speaker (Phase 3 D-09, D-10, 2026-11-17); legal labels from one module with a forbidden-phrase test
- [ ] **NFR-06**: Security: random expiring tokens, rate limits, upload limits, CSP, hashed API keys, secrets only in env
- [ ] **NFR-07**: Privacy: EU hosting, geo only with consent, retention config, `docs/PRIVACY.md` (OpenRouter data policy), fake data only
- [ ] **NFR-08**: Structured logs (pino) and per-record extraction latency log
- [ ] **NFR-09**: TypeScript strict, lint, typecheck, unit and e2e (6 scenarios of SPEC §20) in CI (Phase 3: scenarios 1, 2, 5, 6; scenarios 3 and 4 need Module A and move to Phase 4)

## v2 / Stretch (build only if time allows, tagged *should* or *could* in SPEC)
- **FR-B-04b**: Live viewfinder via `getUserMedia`; perspective crop
- **FR-B-12**: Retry extraction at lower resolution on failure
- **FR-B-21**: Route check on paper records (sets `CUSTOMS_BORDER`)
- **FR-A-07**: Module A offline drafts
- **FR-R-05**: Leaflet route map; ORS ferry detection from `waycategory`
- **FR-O-07**: CSV export of filtered list
- **FR-API-05**: Mapping to Fraunhofer IML / OLF eCMR data model
- Claim-deadline chip, waiting-time evidence, seal numbers, link revoke, webhook test event (research G8-G11)
- Benelux pilot informational reason text

## Out of Scope

| Feature | Reason |
|---------|--------|
| Integration with DSV's real TMS | Prototype uses seeded mock orders |
| Qualified or advanced e-signatures, OTP/eIDAS | Conflicts with usability-over-identity; typed name + drawn signature only |
| eFTI platform connection or certification | We are not a certified eFTI platform |
| Native app, in-app printer discovery | Browsers disallow it; OS print dialog is used |
| DSV single sign-on | Back office uses env-defined users |
| Successive-carrier hand-over UI (box 7), Art. 12 instruction changes | Field exists in data model only |
| Login or identity verification for field users | Principle 1 |
| Unauthenticated order list on field pages | Leaks customer data; CMRs created in office UI/API |
| Tracking, telematics, extra document types, notification center | Outside the CMR/POD scope |
| Course report and business case | Written separately by the team |
| Any claim of legal eCMR equivalence or eFTI certification | Principle 5 |

## Traceability

Each v1 requirement maps to exactly one phase. Stretch (v2) items are not mapped.

| Requirement | Phase | Status |
|-------------|-------|--------|
| FND-01 | Phase 1 | Complete |
| FND-02 | Phase 1 | Complete |
| FND-03 | Phase 1 | Complete |
| FND-04 | Phase 1 | Complete |
| FND-05 | Phase 1 | Complete |
| FND-06 | Phase 1 | Complete |
| FND-07 | Phase 1 | Complete |
| FND-08 | Phase 1 | Complete |
| FND-09 | Phase 1 | Complete |
| FR-T-01 | Phase 1 | Complete |
| FR-T-02 | Phase 1 | Complete |
| FR-T-03 | Phase 1 | Complete |
| FR-T-04 | Phase 1 | Complete |
| FR-T-05 | Phase 1 | Complete |
| FR-T-06 | Phase 1 | Complete |
| FR-B-01 | Phase 1 | Complete |
| FR-B-02 | Phase 1 | Complete |
| FR-B-03 | Phase 1 | Complete |
| FR-B-04 | Phase 1 | Complete |
| FR-B-05 | Phase 1 | Complete |
| FR-B-06 | Phase 1 | Complete |
| FR-B-07 | Phase 1 | Complete |
| FR-B-08 | Phase 1 | Complete |
| FR-B-09 | Phase 1 | Complete |
| FR-B-10 | Phase 1 | Complete |
| FR-B-11 | Phase 1 | Complete |
| FR-B-13 | Phase 1 | Complete |
| FR-B-14 | Phase 1 | Complete |
| FR-B-15 | Phase 1 | Complete |
| FR-B-16 | Phase 1 | Complete |
| FR-B-17 | Phase 1 | Complete |
| FR-B-18 | Phase 1 | Complete |
| FR-B-19 | Phase 1 | Complete |
| FR-B-20 | Phase 1 | Complete |
| FR-O-01 | Phase 1 | Complete |
| FR-O-02 | Phase 1 | Complete |
| FR-O-03 | Phase 1 | Complete |
| FR-X-03 | Phase 1 | Complete |
| FR-X-04 | Phase 1 | Complete |
| FR-X-06 | Phase 1 | Complete |
| FR-R-01 | Phase 2 | Complete |
| FR-R-02 | Phase 2 | Complete |
| FR-R-03 | Phase 2 | Complete |
| FR-R-04 | Phase 2 | Complete |
| FR-R-06 | Phase 2 | Complete |
| FR-R-07 | Phase 2 | Complete |
| FR-R-08 | Phase 2 | Complete |
| FR-O-05 | Phase 2 | Complete |
| FR-O-06 | Phase 2 | Complete |
| FR-API-01 | Phase 2 | Complete |
| FR-API-02 | Phase 2 | Complete |
| FR-API-03 | Phase 2 | Complete |
| FR-API-04 | Phase 2 | Complete |
| FR-X-02 | Phase 2 | Complete |
| FR-A-01 | Phase 4 | Pending |
| FR-A-02 | Phase 4 | Pending |
| FR-A-03 | Phase 4 | Pending |
| FR-A-04 | Phase 4 | Pending |
| FR-A-05 | Phase 4 | Pending |
| FR-A-06 | Phase 4 | Pending |
| FR-A-08 | Phase 4 | Pending |
| FR-P-01 | Phase 4 | Pending |
| FR-P-02 | Phase 4 | Pending |
| FR-O-04 | Phase 4 | Pending |
| FR-X-01 | Phase 4 | Pending |
| FR-X-05 | Phase 4 | Pending |
| FR-X-07 | Phase 4 | Pending |
| NFR-01 | Phase 3 | Pending |
| NFR-02 | Phase 3 | Pending |
| NFR-03 | Phase 3 | Pending |
| NFR-04 | Phase 3 | Pending |
| NFR-05 | Phase 3 | Complete |
| NFR-06 | Phase 3 | Pending |
| NFR-07 | Phase 3 | Pending |
| NFR-08 | Phase 3 | Pending |
| NFR-09 | Phase 3 | Pending |

**Coverage:** 76/76 v1 requirements mapped (Phase 1: 40, Phase 2: 14, Phase 3: 9, Phase 4: 13; Phases 3 and 4 swapped 2026-11-17, Module A is not part of the pitch). No orphans, no duplicates.

---
*Requirements defined: 2026-11-02*
*Last updated: 2026-11-09 to match the built Phase 1 (SPEC 24.4 to 24.8: no wait after Send, always human approval, driver confirmation, click-through screens, zoomable photo, breadcrumbs, driver contact)*
