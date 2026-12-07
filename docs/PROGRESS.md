# CMR Flow progress

## Phase 3: Live extraction, hardening and demo (pitch scope, Module B), in progress

Status as of 2026-11-18: plans 03-01 to 03-10 and 03-13 are done; 03-11 (model lock, `docs/EVAL.md`, recordings) and 03-12 (hosted deploy, Lighthouse, real-device checks, milestone note) are open. Dates: first test run 2026-12-02, final presentation 2026-12-09.

- [x] 03-13 Documents and configuration: `render.yaml` and `docs/DEPLOY.md` (reset flag true on the pitch instance with a strong admin password and off again after 2026-12-09, Free model limits, Database recreation runbook), `docs/DEMO.md` (arrival-led pitch script, honest claims, checklist, four-stage fallback chain), SPEC sections 15, 21, 24.3 and new 24.14, CLAUDE.md fixed decisions (free non-Anthropic model, `EXTRACTION_MODE=replay`), PRIVACY.md risk notes (cached offline shell, reset deletes audit history). The extraction model in these documents is a marked placeholder until plan 03-11 locks it (the model of the committed eval run is provisional).
- Postgres dates: created 2026-11-03, expires 2026-12-03 (recorded in Phase 1). Recreate by the evening of 2026-12-02 (`docs/DEPLOY.md`). Plan 03-12 replaces these with the real dashboard values.
- **Open issue (found in plan 03-10, not fixed in 03-13):** a full Pixel 7 Playwright run on a loaded machine (lint, typecheck and unit tests ran at the same time) had 13 failures: a11y-driver in de and pl (receipt not visible within 15 s), api-v1 "a record in review is readable" (not DONE within 30 s), offline-shell, and office clerk logins that stayed on `/login` because the form hydrated after the fill. Most look like timing under load. **A clean full run on an idle machine is required before plan 03-12**, and any failure that remains must be fixed or documented first.

## Quick task 261110-q7a: Arrival at terminal, an individual QR code per truck visit (SPEC 24.12)

- [x] `Arrival` model, `CmrRecord.arrivalToken` and migration `20261110150000_arrival`; pure arrival logic and `applyArrivalHint` (unit tested)
- [x] Back-office page `/arrivals` (admin and clerk create, print and revoke), `POST /api/v1/arrivals` for the gate system (OpenAPI and `docs/API.md`), public lookup `GET /api/internal/arrivals/{token}`
- [x] Driver page `/a/<token>`: terminal and gate on top, one big "Take a picture" button that opens the camera and continues in the existing capture flow with the order pre-linked; the `x-capture-token` header accepts an arrival token
- The reusable location link (`/capture-links`, `/s/<token>`) is unchanged and still works.

## Phase 2: Office completeness, route checker and external API

- [x] 02-01 Five pinned packages, three optional env settings and the additive Phase 2 migration (WebhookAttempt, GeoCache, RouteCache, new columns and indexes)
- [x] 02-02 Pure route rules engine (R1-R7, F1-F4, transport-date logic, fail-closed) plus single-pass 1 km sampler and per-polygon-part country segmentation
- [x] 02-03 `Order.podStatus` derived inside the kernel transaction and a 13-key allow-listed webhook outbox base
- [x] 02-04 Inbox KPI strip (today on the Europe/Berlin day, median minutes, open reviews per flag), 30 s auto refresh and a route verdict chip column
- [x] 02-05 OpenRouteService client, geocode and route caches and the provider chain live ORS, recorded fixture, countries_only in `checkRoute`
- [x] 02-06 Full webhook event catalogue (captured, extracted, needs_review, flagged, approved, rejected) with the enriched payload; issued and delivered stay reserved
- [x] 02-07 HMAC-signed webhook dispatcher on pg-boss with the 60-1920 s retry schedule (7 attempts), attempt log and SSRF guard at send time
- [x] 02-08 Bearer API keys (sha256 only), per-key and failed-auth rate limits and the seven read endpoints incl. the `(updatedAt, id)` changes feed
- [x] 02-09 Route check stored on records through the kernel, queue job on order link, audited transit override endpoint
- [x] 02-10 Recorded HGV route fixtures from the real ORS and seeded verdicts for all ten orders (live geocode behaviour verified, one fix)
- [x] 02-11 API write side: approve and reject under clerk rules, order upsert, stateless route check, webhook subscriptions, 501 stubs for the Module A endpoints
- [x] 02-12 Capture-link service with admin create and revoke and revoke-aware capture endpoints; seed keeps the Demo dock usable
- [x] 02-13 OpenAPI 3.1 document from the zod schemas (14 paths, 8 events), `/api/v1/openapi.json`, bundled `/api-docs` and a route-file contract test
- [x] 02-14 Admin-only Integrations page: API keys, webhook subscriptions and the delivery log with every attempt
- [x] 02-15 Route check tab on the record page with the advisory text, rules date and audited transit override
- [x] 02-16 Integrator guide `docs/API.md`, deployment and privacy notes, extended smoke script and the end-to-end API spec with a seeded demo key
- [x] 02-17 Capture QR page and one-page four-language A4 sheet (EN, DE, NL, PL), capture point on records

Decisions D-01 to D-22 (details in the phase CONTEXT):

- D-01/D-03/D-04/D-21: free ORS key, live ORS first, committed recorded fixtures as fallback, fixtures recorded from a real key (no synthetic mode)
- D-02: countries crossed from Natural Earth polygons and Turf, ORS only supplies geometry
- D-05/D-06/D-23: the check runs on an order link and on demand, from the order, else from the CMR places
- D-07: Route check tab plus a verdict chip per inbox row
- D-08/D-19: transit override is an audit event plus the stored result, no new version, no reopen
- D-09: pure `evaluateRoute`, fail-closed, date-driven
- D-10: admin-only Integrations page, demo API key from `SEED_API_KEY`
- D-11: six events fire, `cmr.issued` and `cmr.delivered` reserved
- D-12: SSRF guard, public https only in production
- D-13: API approve and reject use the clerk path, actor is the key name
- D-14: `podStatus` is updated inside the kernel, webhooks are an outbox with a stored body
- D-15/D-16/D-20: one reusable capture link per location, one A4 sheet, admins create and revoke
- D-17/D-18: Europe/Berlin day, KPI strip refreshed every 30 s
- D-22: `POST /cmrs` and `GET /cmrs/{id}/pdf` answer 501 until Module A (now Phase 4, swapped 2026-11-17), `GET /cmrs` is a changes feed

Open items:

- ORS live behaviour assumptions: A1 (geocode confidence and layers) was partly wrong and fixed with a free-text locality retry, A2 (`radiuses: [-1, -1]`) confirmed, A3 (geocode auth header) confirmed (all verified in 02-10).
- A Content Security Policy for `/api-docs` is left to Phase 4.
- `cmr.issued` and `cmr.delivered` are reserved and fire from Module A (now Phase 4).
- Webhook subscription secrets are stored in plaintext (HMAC needs the key); API keys are shown once. Retries and the delivery sweep stall while the free Render instance sleeps.
- Visual check of the Phase 2 screens by the team is still to be done (02-16 task 3).

## Phase 1: Kernel and Module B walking skeleton (deployed)

- [x] 01-01 Scaffold, tooling, local Postgres, runtime spike (Next 16 + Prisma 7 + pg-boss 12)
- [x] 01-02 Full Phase 1 schema, DB immutability triggers, pure hash chain, failing skeleton e2e (RED until 01-03)
- [x] 01-03 Kernel createCmr (idempotent, byte-identical originals, genesis event, extract job), capture endpoint, thin field shell, SSR verify page; skeleton e2e green
- [x] 01-04 General kernel write path mutate() (row lock, hash chain, webhook outbox, jobs), History on the verify page, tamper demo and e2e scenario 6
- [x] 01-05 SPEC §8 field model and registry, flat wire schema, validation rules, rules-as-data files, idempotent seed
- [x] 01-06 Field capture flow: language and name, moment, 1-4 pages, on-device quality check, IndexedDB offline queue with exactly-once upload
- [x] 01-07 OpenRouter extraction client (live path unverified), mock client, fixtures and eval script, extract worker, stuck-PROCESSING sweeper, status endpoint
- [x] 01-08 Order matching, order comparison, flags and the strict auto-approval rule inside the kernel (decideInTx)
- [x] 01-09 Office session auth, review inbox with filters, record page with approve and reject
- [x] 01-10 Record tabs (fields, flags, versions, audit trail), office field edits as versions, order link and search
- [x] 01-11 Phone confirmation as version user_confirmed with box-24 assertions, processing/confirm/POD hint/done screens, driver status page
- [x] 01-12 Deployment artifacts (render.yaml, Mailer, demo reset, smoke script, keep-alive, docs/DEPLOY.md); deployed to Render, hosted smoke passes, real-phone walkthroughs done by the user

### Deployment status

- Deployed URL: https://cmr-flow.onrender.com (Render Free web service `cmr-flow`, Frankfurt, deploys `main`; created through the Render MCP connector, not the Blueprint, so `DATABASE_URL` was set by hand)
- Postgres created / expires: created 2026-11-03, free plan expires 2026-12-03 (Postgres 17, `cmr-flow-db`, Frankfurt)
- Hosted smoke check: PASSED 2026-11-03 against the live URL after the immediate-receipt redeploy (commit 77f8b94): health, upload, extraction DONE, NEEDS_REVIEW, verify page, using `scripts/smoke-deploy.ts`
- First hosted build failed: the service-wide `NODE_OPTIONS=--max-old-space-size=384` also capped `next build` and the type check ran out of memory. Fixed in `scripts/build.mjs` (build heap 1536 MB, runtime cap kept), commit feb5523.
- Real-phone walkthrough: done by the user on the hosted app several times (2026-11-03 to 2026-11-04); each pass drove the changes in SPEC 24.4 to 24.8. A final check of the review-fix build is pending its redeploy.

### Spike results (2026-11-02)

- **S1 PASSED**: pg-boss 12.38.0 `fromPrisma(tx)` works inside a Prisma 7.10.1 `$transaction` (driver adapter `@prisma/adapter-pg`). A job sent in the transaction exists after commit and is absent after rollback (`tests/integration/boss-from-prisma.test.ts`). The post-commit send fallback is not needed.
- **S2 PASSED**: `pnpm install`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` (Turbopack) and `next start` all work in the current long repo path (spaces and a comma) with LongPathsEnabled=1 and `core.longpaths=true`. The repo was not moved.
- Health check: `GET /api/health` on `next start` returns `{ok, db, boss, workers:true, mode:"mock"}`; `workers started` is logged exactly once across repeated requests; cookie locale `NEXT_LOCALE` switches `<html lang>` with no URL prefix.

### Decisions

- Node 24 (fixed decision); `.nvmrc` = 24, `engines.node >= 24`.
- Windows long paths enabled (registry + `git config core.longpaths true`); repo stays in the current long path (D-08).
- Local Postgres 17 maps to host port 5433; databases `cmr`, `cmr_test`, `cmr_e2e`.
- pnpm 12 with an `allowBuilds` allow-list in `pnpm-workspace.yaml`; no `dangerouslyAllowAllBuilds`.
- `package.json` has `"type": "module"`; `pino-pretty` is a runtime dependency (static import in `lib/log.ts`).
- `@parcel/watcher` and `@swc/core` (transitive via next-intl) build scripts are deliberately set to `false` in `allowBuilds`; prebuilt binaries are used.
- No `proxy.ts` / `middleware.ts` (it buffers upload bodies); auth is checked in handlers.

### 01-02 notes

- Schema: complete Phase 1 model in one init migration; second migration adds `reject_mutation` triggers (BEFORE UPDATE OR DELETE row, BEFORE TRUNCATE statement) on AuditEvent, CmrVersion, FileRef, Blob. `tests/integration/immutability-triggers.test.ts` proves all 12 rejections.
- `lib/audit/*` is pure (canonicalize/RFC 8785, sha256, `hashEvent`, `verifyChain`); hash object is `{v:1, cmrId, seq, type, actor:{ref,kind}, payload, at, prevHash}` with a millisecond ISO `at`.
- Added `PodStatus` enum and `Order.podStatus` (FR-X-02) so later plans need no schema change.
- Playwright starts the webServer before globalSetup, so `tests/e2e/global-setup.ts` resets only the `public` schema of cmr_e2e (the app already owns `pgboss`).
- `tests/e2e/skeleton.spec.ts` is RED on purpose: `/s/{token}` returns 404 until plan 01-03. Needs `pnpm exec playwright install chromium` once per machine.

### 01-03 notes

- Kernel: `lib/cmr/service.ts` is the single writer. `createCmr` stores the record, byte-identical `bytea` pages (sha256 recomputed on receipt), the genesis `captured` event, a 365-day VIEW share link and the `extract` job (`fromPrisma(tx)`) in one transaction; idempotent by `captureKey` (20-way parallel test: 1 created, 19 replays).
- `resolveActorRef` upserts on the single `identityKey`; the update must be a non-empty no-op (`update: { identityKey }`), otherwise Prisma falls back to find-then-create and parallel calls race.
- `POST /api/internal/captures`: 411 without Content-Length, 413 pre-check, streamed byte cap (`readCappedBody`), max 4 pages x 10 MB, magic-byte + sharp validation (originals never transformed), client sha256 check. Errors always `{error:{code,message}}`.
- `/s/{token}` is a thin client shell; `/v/{token}` is SSR and runs `verifyChain` on every view. Wording only via `lib/legal/labels.ts`; `tests/unit/legal-labels.test.ts` scans app, lib, components and messages for forbidden claims.
- The walking skeleton e2e (`tests/e2e/skeleton.spec.ts`) is green on `next build && next start`.
- Not yet built (later plans): offline queue and quality checks, language/name screen, status page, QR on the Done screen, History section on the verify page.

### 01-04 notes

- `mutate(cmrId, actor, fn, { eventKey?, db? })` in `lib/cmr/service.ts` is the general write path. It takes `SELECT ... FOR UPDATE` on the CmrRecord row, lets `fn` return a `MutationPlan` (version, events, projection patch, webhooks, jobs) and writes everything in one transaction with the hash chain; webhook outbox rows (`WebhookDelivery` with the exact body) and pg-boss jobs (`fromPrisma(tx)`) commit or roll back with it. The `eventKey` check runs under the lock, so a replay writes nothing. Retries (max 3) on P2002/P2034/23505/40001/40P01.
- Proven by tests: 20 parallel mutations give seq 1..21 / versions 1..20 with a valid chain; unicode, floats, nulls and nested arrays verify through a fresh Prisma client; a throwing `fn` or a failing job send leaves no version, event or delivery.
- `tests/unit/kernel-guard.test.ts` fails when anything outside `lib/cmr/service.ts` (plus `lib/storage/postgres.ts`, the tamper/reset scripts and `prisma/seed.ts`) creates history rows or writes CmrRecord, or calls `storage.put`.
- Verify page now has a History section (role plus name from ActorProfile, "Name removed" after redaction) and the data-version fingerprint.
- `pnpm tamper:demo -- <publicId|cmrId> [--seq N]` edits an AuditEvent payload inside one transaction with `DISABLE TRIGGER USER` and always runs `ENABLE TRIGGER USER` afterwards. It refuses non-local databases unless `ALLOW_DEMO_RESET=true`. E2E scenario 6 is `tests/e2e/tamper.spec.ts`.

### 01-05 notes

- `lib/cmr/schema.ts` is the SPEC §8 model (`Field<T>` leaves, plus plain `assertions` that are hashed inside version data). `lib/cmr/fields.ts` holds `FIELD_REGISTRY` (IRU box, legacy box, article, group, key flag, editable) and `keyValues`; the 11 key fields are exactly the SPEC list. `labelKey` is `fields.<path>`; the `fields` message namespace is added by the first UI plan that renders labels.
- `lib/cmr/wire.ts` is the flat schema the vision model fills (`documentType` cmr|other|unknown, key fields as `{v,c}`). One `FLAT` table drives the zod schema, `toCmrFields` and `toWire`, so the round trip cannot drift. `wireShape` is exported for per-key salvage (D-04).
- `lib/validation/rules.ts` (FR-B-13) takes `{ now, captureDate, isoCountries? }`; no clock reads inside. It only lowers confidence to 0.3 or re-parses a weight from its verbatim text (`WEIGHT_REPARSED`); it never sets a null. `parseEuropeanNumber` handles "1.250,5", "1 250", "12,500 kg", "0,85".
- Rules as data: `data/eu-members.json`, `data/route-rules-meta.json` (version, checkedOn, staleAfterDays, sources incl. Natural Earth), `data/borders/ne_50m_admin_0_countries.geojson` (3.08 MB, 242 features, fetched with `pnpm tsx scripts/fetch-borders.ts`). `loadIsoCountries()` reads `ISO_A2_EH`.
- `pnpm db:seed` is idempotent (upserts only): 10 invented orders, API key "demo" (sha256 of the key; generated key printed once, or `SEED_API_KEY`), office users from `BACKOFFICE_USERS` (scrypt `scrypt$16384$salt$hash`, re-hashed only when the password changed), and the "Demo dock" capture link URL.

### 01-06 notes

- Field capture flow at `/s/{token}` (client shell, still token-independent HTML): language and name (once, `localStorage` `cmrflow.actorName`, `cmrflow.deviceId`), moment (Delivery preselected), 1-4 pages (Move up/down, Remove with 6 s Undo, zoom viewer), then send. `?order=`, `?moment=` and `?mock=` are read from the URL. The language list posts to `POST /api/internal/locale` (cookie `NEXT_LOCALE`) and calls `router.refresh()`.
- Photos are prepared on the phone (`lib/client/preprocess.ts`): `createImageBitmap(..., { imageOrientation: 'from-image' })` with an `<img>` fallback, long side capped at 2400 px (two-pass below half size), JPEG 0.85, original file name kept, regular `<canvas>` released after use, pages processed one at a time.
- Quality check (`lib/client/quality.ts`, pure and unit-tested): Laplacian variance, mean luminance, original short side. **All thresholds in `lib/client/quality-thresholds.ts` are UNCALIBRATED** (blur variance 60, dark below 60, bright above 250, short side 1000). Measured on the synthetic fixtures only: sharp sample variance 3678 and luma 246, blurred twin variance 1.8. Real phone photos in sunlight are still needed (Phase 4) before these numbers mean anything.
- Offline queue (`lib/client/queue.ts`, `idb`): DB `cmrflow` v1, store `captures` keyed by `captureKey`, pages as `ArrayBuffer` + mime + sha256. Written before the first network attempt. Single-flight `drain()` on app open, `online`, `visibilitychange` and a jittered backoff timer (5 s, 15 s, 45 s, 135 s, then 300 s max). Upload uses `XMLHttpRequest` (real progress) with a 90 s timeout and the same `captureKey` on every retry; the server answers a replay with 200. After the server acknowledged, the item keeps only the receipt (photo bytes are dropped). Without IndexedDB it falls back to memory and shows the "cannot save photos while offline" notice.
- `field.networkError` / `serverError` are back to the UI-SPEC wording ("saved on this phone", "your photos are safe"); both are now true.
- E2E: `capture-flow` (order, undo, max 4, 48 px targets, persistence, blurry override recorded, 2400 px resize with EXIF orientation 6), `capture-offline` (offline then online, lost response). Real-device behaviour (camera, iOS canvas cap, storage eviction) is NOT covered.

### 01-07 notes

- Extraction library in `lib/extraction/`: `ExtractionClient` interface, plain-`fetch` `OpenRouterClient` (non-strict tool, `tool_choice` forced function or `auto` plus an explicit "call the tool" line), `checkModel` boot check (`pnpm check:model`, also run in the background at live worker start; logged, never fatal), `parseCompletion` (per-key salvage, one-level JSON-in-string repair) and a mock client. Mock and live share the parser; the mock returns an OpenRouter-shaped completion built from `fixtures/cmr-images/<stem>.expected.json` (or `<stem>.mock.json` verbatim for failures).
- `OPENROUTER_DATA_COLLECTION` (allow|deny): unset means allow for free-tier slugs, deny otherwise. A free-tier slug with explicit deny prints a loud boot-check warning. `docs/PRIVACY.md` says free endpoints may log prompts, about 20 req/min, only invented fixtures.
- Pipeline (`lib/extraction/pipeline.ts`): READING, model call outside any transaction (one retry on unusable output), CHECKING, then one `mutate()` with `eventKey: 'extracted:<cmrId>'` writing version 1 (reason `extracted`), the `extracted` event (model, provider, usage, latencyMs, parseStatus, droppedKeys, repairs, `rawSha256` = sha256 of the RFC 8785 canonical raw body) and the projection incl. the raw body. `buildExtractedVersion` and `decideAfterExtraction` are separate so 01-08 replaces only the latter. Partial output: every confidence capped at 0.5 (`capConfidences`). Unusable output: `EXTRACTION_FAILED` (block), pipelineState FAILED, reviewStatus NEEDS_REVIEW.
- The kernel now accepts a projection-only plan (`events: []` without a version, webhook or job) for transient pipeline states. A version plan without an event is still rejected (tested).
- Sweeper: every minute and once at worker start, PROCESSING records older than 2 minutes get a new `extract` job (`singletonKey` + `singletonSeconds: 120`); duplicates are harmless because of the eventKey. Extract worker polls every 1 s (`pollingIntervalSeconds`), `localConcurrency: 1`.
- Status poll: `GET /api/internal/captures/{statusToken}` (SPEC FR-B-16 updated). Returns pages with view-token file URLs, flags, key fields, match, `confirmed`, `viewUrl`, `rescanUrl`; `no-store`, no actor names.
- T-01-32: `acceptMockScenario()` drops the `mockScenario` field and `x-mock-scenario` header in live mode, so it is never stored; `scenarioFor()` ignores it in live mode too. Tested through the real route in live mode.
- Fixtures: `pnpm fixtures:make` renders 9 invented CMR images (Playwright Chromium, Caveat OFL font for handwriting, sharp rotation, noise, JPEG q85) plus ground truth, `generic.expected.json` and the `bad-json`, `no-tool-call`, `length`, `partial` failure bodies. `pnpm eval:extract` prints per-field accuracy; in mock mode 100 % only proves the plumbing, not model quality.
- NOT verified: the live OpenRouter path (no key, nothing sent). The request shape, boot check and error handling are covered by offline unit tests against recorded OpenRouter-shaped fixtures that were written by hand from the documented response shape, not captured from the real API.

### 01-09 notes

- Office auth: `lib/auth/session.ts` signs an HS256 JWT (jose, 8 h, claims sub/username/role) into the `cmr_session` cookie (httpOnly, sameSite=lax, secure in production). Stateless: a removed user keeps access until expiry. Without `SESSION_SECRET` a fixed dev secret is used outside production only; production refuses to start without >= 32 chars (lib/env.ts). No `proxy.ts`/`middleware.ts`: pages call `requireOfficePage`, handlers go through `defineRoute({ auth: 'office' | 'office:admin', csrf: true })` (`lib/auth/guard.ts` reads the Cookie header, so handlers are testable without Next).
- `defineRoute` CSRF: unsafe methods need an `Origin` header equal to the `APP_BASE_URL` origin (missing Origin is refused, 403 CSRF_ORIGIN). `APP_BASE_URL` must therefore be the real public URL on Render.
- Login (`POST /api/internal/office/login`): scrypt verify, an unknown user still pays for one scrypt run against a dummy hash, same 401 INVALID_CREDENTIALS body for both. Throttle 5 failures per 10 min per IP (first `x-forwarded-for` hop), in memory, single instance only.
- Office layout shows the sidebar only when a valid session exists, so `/login` renders bare in the same route group. URLs: `/login`, `/inbox`, `/cmr/[id]`.
- Inbox (`lib/office/inbox-query.ts`): default `NEEDS_REVIEW`; filters status, flag, origin, moment, date range (created, inclusive end day), text (receipt, order, consignee); `select` of projection columns only. Mangled URL params fall back per filter. "Load more" raises `take` in steps of 50 up to 200.
- Decisions (`lib/cmr/review.ts`): `approveRecord` / `rejectRecord` use `mutate()` with an `office_user` actor labelled by username; approve is 422 BLOCKING_FLAGS while a block-severity code is in `flagCodes`, 409 NOT_REVIEWABLE while PROCESSING/NONE; approve of an APPROVED record and an identical re-reject are no-ops; approve -> reject -> approve is allowed (each a new event). Projection sets `decidedBy: 'office'`, `decidedAt`, `rejectReason` (cleared on approve) in the same transaction as the event; webhooks `cmr.approved` / `cmr.rejected` go to the outbox. The driver status endpoint already returns `rejectReason`; the driver UI for it is a later plan.
- `messages/{en,de}/office.json` and `flags.json` added (13 flag codes, short + detail). The `fields` namespace was NOT added (the record page shows only three projection values); 01-10 owns it.
- Not verified: DE copy has not been read by a native speaker; no Lighthouse/axe pass on the office pages; the record page layout is only checked at 1280 x 800.

### 01-08 notes

- Pure layer (`lib/validation/`): `match.ts` (word-padded trigram Dice similarity, no pg_trgm; exact reference first, otherwise weights 0.4 consignee, 0.2 postcode/city, 0.2 plate, 0.1 sender, 0.1 packages/weight within 5 %; thresholds `MATCH_MIN` 0.8, `MATCH_GAP` 0.15, `SUGGEST_MIN` 0.5, `WINDOW_DAYS` 10, top 3 candidates), `compare.ts` (DATA_MISMATCH on consignee similarity < 0.8, city, packages, weight +-5 %), `calibrate.ts` (min only; compare conflicts capped at 0.5, so the D-04 partial cap survives), `evaluate.ts` (flags and the approval rule, table-tested, deterministic, no sampling).
- `lib/cmr/decide.ts` `decideInTx(ctx, input)` runs inside the mutate callback: validators, candidate orders (exact reference, clerk choice, +-10 days), match, compare, calibrate, duplicate check, evaluate. It only reads through `ctx.tx`; the plan parts it returns (data, events, projection, webhooks) are written by the kernel. Extraction, the phone confirmation (01-11) and office edits (01-10) all call it.
- Kernel: an event item can carry `asSystem: true` and is then hashed under the system actor (so `approved` can follow a field user's `confirmed` in one transaction). Webhook outbox rows `cmr.approved` / `cmr.needs_review` are written on transitions (also by `failExtraction`). No dispatcher yet (Phase 2).
- A weight typed by a user or clerk is no longer overwritten by the printed text in `validateFields` (it would have undone every weight edit). Found while writing the re-evaluation test.
- `lib/data/loaders.ts` reads are scoped to `data/` (Turbopack warned about tracing the whole project once the loader entered the instrumentation import trace).
- Calibration caveat: the confidence numbers are the model's own and are NOT calibrated on real phone photos; thresholds are starting values tuned on the synthetic fixtures. Approval therefore never rests on confidence alone.
- Tests: 107 unit tests in `tests/unit/validation`, `tests/integration/decide-scenarios.test.ts` for the D-17 scenarios (approved, duplicate by order+moment and by sha256, mismatch, unsigned, not-a-cmr, unmatched, suggested, partial, rejected-is-not-a-duplicate, revert, sticky clerk decisions, manual order), e2e covers system auto-approval and the 422 BLOCKING_FLAGS approve path.

### 01-10 notes

- Record page `/cmr/[id]`: order match panel and the field grid in the first tab of an accessible tablist (Fields / Flags / Versions / Audit trail, arrow keys, Home, End). The server renders every panel and the client only hides inactive ones. The page still shows moment, origin, captured, decision and reject reason above the tabs.
- Field grid (`FieldGrid`, `FieldRow`): groups, labels, IRU box numbers and edit permissions all come from `FIELD_REGISTRY`; confidence tone from `confidenceTone(c, 'office', source)`. Goods lines render as one table each (Goods line n). An empty value says "Not found", never a guess. Inline edit uses the registry type (number, date, time, select for boolean/enum, comma list); empty clears the field.
- `messages/{en,de}/fields.json` covers every registry field (a unit test checks EN and DE against the registry). DATA_MISMATCH details and the LOW_CONFIDENCE field list now show labels, not raw paths. 01-11 can reuse `fields.*` and `lib/cmr/field-label.ts`.
- Routes (all `defineRoute`, office session; POST also Origin check): `POST /api/internal/office/cmrs/{id}/edit` (1..20 edits, 422 INVALID_EDIT for unknown, non-editable or ill-typed values, 409 NOT_REVIEWABLE while PROCESSING), `POST .../cmrs/{id}/order` (404 ORDER_NOT_FOUND), `GET /api/internal/office/orders?q=` (1..100 chars, reads at most 500 orders, ranks in memory with `lib/cmr/order-search.ts`, returns at most 10).
- Policy: an edit never makes a record APPROVED by itself (T-01-55, see SPEC 24.3); a hand-picked order is remembered across later edits via the last `matched` event. Found while testing: without this, the next edit would re-run scoring and drop the link.
- Versions tab shows the field-level diff from `lib/cmr/diff.ts` (pure) with text prefixes "was" / "now"; the Audit tab runs `verifyRecord` on every page view (it reads all stored page bytes), which is fine for a record of a few pages but would need caching for large volumes.
- E2E `office-edit-verify`: scenario 5 (edit packages 9 to 10, version 2, chain verified, `/v/{token}` still passes), order link by search, accept suggestion, tab keyboard use. Specs that link a record to a seeded order reject it at the end so later clean-POD specs are not flagged as duplicates.
- Not verified: DE copy is not native-reviewed; the page was not checked visually beyond Playwright assertions at 1280 x 800 (no screenshot review, no axe/Lighthouse run); tabs and inline edit were only exercised with Chromium.

### 01-11 notes

- Server: `lib/cmr/confirm.ts` (`confirmCapture`) writes version `user_confirmed` through `mutate()` + `decideInTx`, event `confirmed { paths, reviewed, podAssertion, box24Acknowledged }`; `lib/cmr/capture-status.ts` is now the one builder of the status document (GET poll, confirm response). Rules are in SPEC 24.3.
- `lib/validation/evaluate.ts`: a `not_signed` statement from the phone now always yields POD_INCOMPLETE, also when a signature was detected (the 01-08 code ignored it in that case). Unit-tested.
- Phone UI (components/field): `PostSendFlow` follows the status document through ProcessingStep (F5), ConfirmStep + ConfirmFieldRow (F6), PodHint (F7) and DoneStep + VerifyQr (F8). `lib/client/status-poll.ts` (2 s, survives network errors), `lib/client/confirm-draft.ts` (edits and ticks kept in localStorage per status token), `lib/client/edit-input.ts` (typed input to value; "3.200" is read as 3200). The `fields` namespace labels the rows.
- `/status/{token}` is a thin client shell (no Prisma) polling every 5 s until the office decided. Scan again marks the finished capture as seen so the capture page does not reopen it.
- Specs that depend on order of execution: `office-review` rejects its clean record at the end so `scan-pod-approved` (the only UI upload of `pod-clean-100002`) is not a duplicate.
- Not verified: DE copy is not native-reviewed; nothing ran on a real phone or in WebKit; no service worker yet, so the confirm step needs a connection (a failed confirm shows a retry message, the draft is kept); Edit exists only on amber rows (as in the UI-SPEC), so a wrong value that the model was sure about cannot be fixed on the phone, only by the office; "Possible order {ref}: tap to check" shows the printed reference only and has no tap action (the status document carries no order data on purpose).



### 01-12 notes

- `render.yaml` Blueprint: free web service `cmr-flow` and free Postgres 17 `cmr-flow-db`, both Frankfurt. Start command `pnpm prisma migrate deploy && pnpm db:seed && pnpm start` (no pre-deploy step on Free). Secrets are not in the file: `SESSION_SECRET` is generated, `APP_BASE_URL`, `BACKOFFICE_USERS`, `RESEND_API_KEY`, `OPENROUTER_API_KEY`, `EXTRACTION_MODEL` are `sync: false`. Build uses `pnpm install --frozen-lockfile --prod=false`.
- `lib/mail`: `Mailer` interface, `ResendMailer` (plain fetch to api.resend.com, 15 s timeout, no new dependency) and `ConsoleMailer` (metadata only). `RESEND_API_KEY` and `MAIL_FROM` are now in `lib/env.ts`. Not wired into any flow yet.
- `pnpm db:reset-demo` (`scripts/demo-reset.ts`): needs `ALLOW_DEMO_RESET=true` always; one transaction with `DISABLE TRIGGER USER` on the four protected tables, `TRUNCATE` of records and history, `ENABLE TRIGGER USER` in `finally`; purges pg-boss jobs via `deleteAllJobs(queue)`; re-runs the seed. Orders, capture links, users and API keys are kept. The kernel-guard allow-list already named this script, so it was not changed.
- `scripts/smoke-deploy.ts`: health (90 s cold-start retry), upload with mock scenario `generic`, extraction DONE, NEEDS_REVIEW, verify page. `.github/workflows/keepalive.yml` is the fallback pinger; UptimeRobot every 5 minutes is the primary.
- Not verified without a real Render environment: the start command end to end, memory limit under extraction, TLS from the app and from the scripts to Render Postgres, the cold-start behaviour, the Free tier limits quoted in `docs/DEPLOY.md`.

### 01-12 follow-up: phone flow report (two issues)
- "Sent twice" (checked, not a duplicate): upload at step 3 is by design, it creates ONE `CmrRecord` (idempotent by `captureKey`), and confirming at step 4 adds version 2 `user_confirmed` to the same record. What the human saw is the record appearing in the office queue before the driver confirmed. Fix: derived marker "Awaiting phone confirmation" in the inbox row and the record header (`lib/cmr/awaiting.ts`, 30 min grace, no migration, review is not blocked). Regression: `tests/integration/phone-flow-single-record.test.ts`, `tests/e2e/phone-flow-single-record.spec.ts` (exactly one upload POST and one record, version 2 on the same record, marker before and after). Amendment in SPEC 24.3. Open: auto-approval and the `cmr.approved` / `cmr.needs_review` webhooks still fire at the end of the reading, before the phone confirmation.
- Confirm screen: every key field has an Edit button (FR-B-17 amended). Saving the stored value again is dropped (`isSameValue`). E2E edits a high-confidence field and checks version 2 (`source: user`, confidence 1.0, unedited fields unchanged).

### 2026-11-03: phone flow without extraction wait, always human approval (quick task 261103-r7w)

Decided by the user after a walkthrough of the hosted app. Amendment: SPEC 24.4 (supersedes the 24.3 bullets on auto-approval, phone confirmation, the confirm screen and the awaiting-phone marker). Commits: 8ec0687 (driver flow and strict quality gate), dd67544 (server: always human approval), 23d105b (e2e suite and smoke script), plus the docs commit.

- Driver: photo, strict two-step quality gate (Retake primary, Escape retakes, Send anyway then Yes keep this photo; kept photos are logged and raise QUALITY_OVERRIDE), Send, then the done screen with receipt, verify QR and Check status at once. No processing wait, no confirm screen, no box-24 question, no order input. The quality thresholds are still uncalibrated on real phone photos (Phase 4); no numbers were added.
- Server: no auto-approval path. Every finished extraction is NEEDS_REVIEW; only an office user approves (kernel guard in `mutate()`, test `tests/integration/approval-guard.test.ts`). POD_INCOMPLETE comes from the document alone. The phone status document carries receipt, capture time, page count and the decision only. Inbox chip "No flags, ready to check" is a non-binding hint.
- Removed: AUTO_APPROVE and AUTO_APPROVE_THRESHOLD (env, render.yaml; old values are ignored), holdApproval, ProcessingStep, ConfirmStep, ConfirmFieldRow, PodHint, PostSendFlow, confirm-draft, edit-input, the confirm route, lib/cmr/confirm.ts, confirm-fields.ts, lib/cmr/awaiting.ts and the awaiting-phone chips.
- Kept dormant: data.assertions in the version schema, VersionReason user_confirmed and its office label (older hashed versions), the POD_SIGNATURE_DISPUTED flag code and messages (stored flags must still render), the system_approval_reverted path (reverts legacy system approvals).
- E2E: new helpers sendAndGetReceipt and waitForRecord; scan-pod-approved became scan-pod-clean (clerk approves by hand, no /confirm request, phone status document without extraction data, one cmr.approved webhook row); scan-pod-unsigned (no hint, POD_INCOMPLETE, approve refused 422 BLOCKING_FLAGS); capture-flow covers the gate (Retake, Escape, two-step keep); phone-flow-single-record is now one send, one record, one version. smoke-deploy: health, upload, extraction DONE, NEEDS_REVIEW, verify page.
- Verified (local, final state): `pnpm lint` and `pnpm typecheck` clean; `pnpm test` 50 files, 496 tests passed (unit and integration against Docker Postgres); `pnpm test:e2e` 26 passed, 0 failed, 0 skipped (Pixel 7 project, mock extraction). Hosted smoke PASSED after deploy. Not run: a real phone, WebKit.
- Open: FR-O-06 "% auto-approved" needs a replacement metric (Phase 3); CLAUDE.md still says "auto-approval" in the project description; the live Render env may still carry AUTO_APPROVE variables (ignored).

### 2026-11-04: driver confirms a readable and signed document, whole-photo preview with loupe (quick task 261104-3as)

Decided by the user after the hosted walkthrough of the immediate-receipt flow. Amendment: SPEC 24.5 (corrects 24.4, which had removed the driver's signed question). Commits: d4ed069 (server requires and records the attestation, pure loupe and gate logic), fe62885 (phone UI), 070fbe2 (back-office block) and the e2e, smoke script and docs commit that follows them.

- Driver: after the unchanged quality gate the pages step shows the whole photo (never cropped) with a rectangular 3x loupe at its bottom right, moved by touch, drag, mouse or arrow keys. ONE required checkbox (readable and complete, and signed for the chosen moment) must be ticked before Send; the hint "Tick the box to send" stays visible until then; any page change resets the tick.
- Server: `attestation` multipart field required (400 `VALIDATION_ERROR` when missing, a flag is not true, malformed, or its moment differs from the form moment). Stored as `{qualityOk, signed, moment, at, actorName}` in `CmrRecord.meta` and in the hash-chained `captured` event; no migration.
- A claim, not evidence: `evaluate.ts` and `decide.ts` are untouched. An unsigned delivery attested as signed still carries `POD_INCOMPLETE` and cannot be approved; the record page shows a "Driver confirmed" block and, in that case, the line "The driver confirmed it is signed, but no receiver signature or stamp was detected in box 24".
- Older queue entries without an attestation are never sent: shown as not sent with Take photos again and Discard.
- Wording: all live "auto-approval" statements removed from CLAUDE.md, .planning/PROJECT.md, REQUIREMENTS.md, ROADMAP.md, SPEC (FR-O-06 and the demo KPI line now read: records today, median minutes from capture to approval, open reviews by flag) and code comments. Remaining mentions in SPEC are the 24.3 bullets marked superseded, the 24.4 history paragraph and "Removed" bullet and one 24.5 sentence saying the KPI is gone.
- E2E: `sendAndGetReceipt` now checks preview and loupe, Send disabled with the hint, ticks, then sends; new `tests/e2e/attestation.spec.ts` (one checkbox, tick reset on add/reorder/remove, loupe position and movement, recorded claim in the captured event and on the office page, pickup wording); scan-pod-unsigned asserts the mismatch line, scan-pod-clean its absence; field-de checks the German texts. API posters and `scripts/smoke-deploy.ts` send a valid attestation.
- Verified (local, final state): `pnpm lint` and `pnpm typecheck` clean; `pnpm test` 54 files, 547 tests passed (35 unit files with 389 tests, 19 integration files with 158 tests); `pnpm test:e2e` 31 passed, 0 failed, 0 skipped (the first run had 30 passed and 1 failed, a wrong locator in the new pickup test; fixed and re-run).
- Open: quality thresholds still uncalibrated on real photos; loupe and checkbox not yet checked on a real iPhone Safari or old Android; hosted smoke check after the deploy (the smoke script now sends the attestation).

### 2026-11-04: phone flow as click-through screens without scrolling (quick task 261104-4x3)

Decided by the user after testing 261104-3as on a real phone (blur and darkness checks work; the driver had to scroll to the confirmation and could get lost among the page controls). Amendment: SPEC 24.6 (the UI of 24.5 is superseded; server contract, recording and office display are unchanged). Commits: afaa360 (full-height screens with a bottom action bar), a201ddb (photo check and pages screens, pure logic, messages), d0c30b5 (signature reset and QR size fix), 614b6b5 (e2e) and the docs commit.

- Driver flow: language and name, moment, take photo, automatic quality gate (unchanged), Screen A photo check per photo (whole photo, FIXED 3x magnifier at the bottom right, four one-line requirement bullets, one short responsibility sentence, one box per photo, Next / Retake photo), Screen B pages and signature (thumbnails, Earlier / Later / Remove on the selected page, inline undo, Add another page through the gate and Screen A again, one signature box, Send), receipt. The upload still sends one `attestation {qualityOk, signed, moment, at}`; `at` is the time of the signature tick.
- Layout: every driver screen is a 100dvh column (`FieldScreen`: body plus bottom action bar, primary button always last). Measured photo area on Screen A: 224 px at 360x640 (35 % of the viewport), 428 px at 390x844, 423 px at the Pixel 7 emulation (412x839 inner height).
- Removed: `PhotoPreview`, `AttestationPanel`, the movable-focus math (`pointToFocus`, `nudgeFocus`, the marker), the full-screen zoom button on the phone, and the messages `attestHeading`, `attestConfirmDelivery`, `attestConfirmPickup`, `attestExplain`, `attestTickBox`, `loupeHint`, `previewLabel`, `zoomPage`, `moveUp`, `moveDown`.
- Fixed on the way: an undo that restores the same page list used to bring the old signature tick back (the tick is now cleared on every page change); the receipt QR shrinks below 224 px only when the 360x640 receipt would scroll.
- Verified (local, final state): `pnpm lint` and `pnpm typecheck` clean; `pnpm test` 54 files, 550 tests passed; `pnpm test:e2e` 36 passed, 0 failed, 0 skipped (final full run). History of the e2e runs: first full run 33 passed and 3 failed (signature tick came back after Undo; receipt scrolled by 14 px at 360x640; the QR at the Pixel 7 size was 218 px, below the existing 224 px check), then the two affected specs 11 passed, then the final full run 36 passed.
- Open: real-device check on old Android and iOS Safari 16 (dvh, safe-area padding, camera return); the magnifier at the bottom right can cover box 24 on the full photo; German copy is longer, the DE screens fit 360x640 without scrolling but the photo area there was not measured; the quality thresholds are still uncalibrated on real photos (Phase 4).

## 2026-11-04: zoomable photo, breadcrumbs, way back (SPEC 24.7)

UX fixes after a real-phone test: the fixed magnifier is replaced by the zoomable photo (PhotoStage with the office pan/zoom viewer), Screen B shows the selected page large, breadcrumbs (Name > Type > Photo > Send) replace "Step n of 4" and lead back to finished steps, Retake replaces the selected page, and the language, moment and empty screens fill the height. `lib/client/loupe-math.ts` and its test were removed. Photo area measured in e2e: 224 px (360x640), 428 px (390x844), 423 px (Pixel 7); pages preview 236, 440, 435 px.


## 2026-11-04: driver contact after Send (SPEC 24.8, quick task 261104-j72)

Decided by the user: the office cannot reach a driver who has closed the app. After Send, the receipt screen opens a sheet that asks for ONE contact (mobile number or email), typed twice, with a short why / which-is-better / who-sees-it text. Saved on the phone and once on the server, changeable from the header menu, shown on the office record page with Call, WhatsApp and mailto links.

- Server: new mutable table `DriverContact` (additive migration, outside the audit chain, versions, webhooks, status document, API and CSV), `POST /api/internal/driver-contact` (zod, E.164 or email normalisation, statusToken plus device binding with one 404 for unknown token and foreign device, in-memory rate limit 10 per 10 minutes), daily `contact-purge` job with `CONTACT_RETENTION_DAYS` (default 90), `docs/PRIVACY.md` updated, demo reset clears the table. New dependency `libphonenumber-js` (min build).
- Phone: `ContactSheet` (full-height layer built from `FieldScreen`), `lib/client/contact.ts` (localStorage store, sync with retry on open, `online`, visible and every receipt), saved contact and "Change contact" in the header menu, EN and DE strings.
- Office: "Driver contact" block, loader `lib/office/driver-contact.ts` (office-only, enforced by a source grep test).
- Verified (local, final state): `pnpm lint` and `pnpm typecheck` clean; `pnpm test` 57 files, 582 tests passed; `pnpm test:e2e` 45 passed, 0 failed, 0 skipped (one full run, first try; Pixel 7 project, which includes the sheet at 360x640 and 412 px wide without scrolling and the 48 px target check). Not run: a real phone, WebKit.
- Tests: new unit tests (normalisation, rate limiter, env, client store), integration tests (endpoint, retention, privacy proof, loader, import boundary), e2e `driver-contact.spec.ts`; `sendAndGetReceipt` dismisses the sheet by default.
- Open: OTP verification of the contact (later); real-device check of the sheet on old Android and iOS Safari 16; the rate limiter guards only this endpoint; an inbox chip for "no contact" was skipped; German copy of the sheet is machine-assisted.

## 2026-11-09: hash-chain verifier ties history to the record head, versions and files (code review CR-01)

`verifyChain` used to prove only that the rows it was given agreed with themselves, so deleting the last events (or all of them), or rewriting a version or a file together with its own hash, still showed "valid" on `/v` and in the audit tab.

- `lib/audit/chain.ts` stays a pure function; hashing and canonicalisation are untouched, so existing records still verify. New inputs: `head {seq, hash}` (from `CmrRecord.headSeq / headHash`, supplied by `lib/cmr/chain-loader.ts`, which now reads record, events, versions and files in one repeatable-read snapshot so a concurrent write cannot look like truncation). New checks: event count and last hash equal the record head; version numbers run 1..N; every version matches the `version {versionNo, dataHash}` fingerprint in exactly one event and every fingerprint has its row; stored original pages match `pages[]` (page, sha256, bytes) of the `captured` event, both directions (a non-original file such as a signature is not required to be listed).
- Result: `ChainVerdict` gains `headValid`, `anchorsValid` and `failures` (`chain`, `head`, `versions`, `versionAnchors`, `files`, `fileAnchors`); `brokenAtSeq` still means a broken link only. The `/v` page lists the failed checks under the red banner and the audit tab under its status line (EN and DE, `verify.failures.*`). The audit tab key `chainFailedDetail` is replaced by that list.
- Legacy and young records: no head passed means no head check; no versions means nothing to compare; no event with a `pages` list means the page cross-check is skipped.
- Tests: unit tests for each failure mode and each legitimate shape in `tests/unit/audit/chain.test.ts`; `tests/integration/chain-anchors.test.ts` tampers in Postgres with the tamper-demo technique (triggers off for one statement, always back on) for last event, all events, version dataHash, rewritten version, deleted version, file sha256, replaced blob plus sha256 and deleted FileRef, and checks that fresh, extracted, edited, approved and legacy-shaped records still pass.
- Open: `CmrRecord` is itself mutable, so an attacker who rewrites head, events and hashes consistently is still not detected; anchoring the head outside the database (export, webhook payloads) is the remaining step.

## 2026-11-09: an approval is reopened when its data changes (SPEC 24.9, code review CR-02)

An approved record used to stay APPROVED when a clerk edited a field, linked or changed the order, or a re-evaluation raised a blocking flag: no event, no new webhook, and the earlier `cmr.approved` described stale data.

- `decideInTx` now reopens an office-approved record to NEEDS_REVIEW (clears `decidedBy` and `decidedAt`) when a stored field value changes, the order link or match status changes, or a blocking flag is present after re-evaluation. It appends the new event type `reopened` (reasons, blocking codes, previous decision) and emits `cmr.needs_review`, in the same `mutate()` transaction. Rejections, flag-only refreshes, confidence-only changes, same-value edits and links to the same order leave the decision alone. The kernel approval guard is untouched.
- `reopened` is labelled in EN and DE (`verify.json`, used by the audit tab and the public history); the chain verifier needs no change (event types are opaque to it).
- Tests: `decide-scenarios.test.ts` (flag-only refresh, confidence-only, value change with re-approval and webhook counts, blocking flag only, reject sticky also against edits) and `office-edit.test.ts` (edit reopens, edit adds a blocking flag, same-value edit no-op, rejected stays, order change and first link reopen); every scenario ends with a valid chain.

## 2026-11-09: review warnings WR-01 to WR-08 fixed (SPEC 24.10)

One commit per finding, each with its tests. Details and decisions are in SPEC 24.10.

- WR-01: the capture upload rate-limits by client IP (30 per minute), checks Content-Length and looks up the capture link from the new `x-capture-token` header before it reads the body. The phone client, the smoke script and the test helpers send the header.
- WR-02: one `clientIp` (`lib/api/client-ip.ts`, env `TRUSTED_PROXY_HOPS`, default 1) takes the Nth entry from the right of `x-forwarded-for`. No shared `unknown` bucket: login is limited per address (5) and per username (10) and counts attempts before scrypt; the contact limiter uses the IP only (status token when there is no address).
- WR-03: the sweeper counts re-enqueues in `CmrRecord.meta` and fails a record through the kernel after `EXTRACT_MAX_SWEEPS` (default 3).
- WR-04: the driver's typed name is no longer in the hashed `captured` payload (meta only).
- WR-05: unknown route errors log `summarizeError()` instead of the raw error; a forced Prisma failure test proves a contact value stays out of the log output.
- WR-06: pg-boss is resolved only when a plan enqueues a job; approve, reject and edit work with pg-boss down.
- WR-07: the exact order reference lookup uses the `compact()` normalisation of the matcher.
- WR-08: the public dev session secret works only for NODE_ENV `development` or `test`.
- Open: info items IN-01 to IN-09 are untouched; the capture-link and status GETs still have no limiter; the in-memory limiters and the login throttle hold for one instance only; the Order reference lookup has no index (tiny table).


## 2026-12-01: automatic approval at an order match of at least 0.80 (SPEC 24.15, quick task 261201-aa1)

Decided by the user: a Module B record whose extracted data matches its DSV order with at least 80 % confidence is approved by the system, a clerk only looks at the rest. This replaces "always human approval" (SPEC 24.4); 24.4 stays for the phone flow and the quality gate.

- Rule (`lib/validation/auto-approve.ts`, pure): at the first reading, MATCHED to exactly one order, match confidence (the existing FR-B-14 score: 1.0 for an exact printed reference, otherwise the weighted field agreement; a suggestion or no match counts as 0) at least `AUTO_APPROVE_MIN_MATCH` (default 0.8, above 1 switches it off, in `.env.example` and `render.yaml`), and no hard-stop flag. Hard stops: `POD_INCOMPLETE`, `ORDER_UNMATCHED`, `EXTRACTION_FAILED`, `NOT_A_CMR` (the block flags) plus `DATA_MISMATCH`, `DUPLICATE_SUSPECTED`, `RESERVATIONS_DELIVERY`. `LOW_CONFIDENCE`, `EXTRACTION_PARTIAL`, `RESERVATIONS_LOADING` and `QUALITY_OVERRIDE` do not stop it. An order link from a clerk or from an arrival QR code never approves; an office edit or manual link never approves.
- `decideInTx` writes, in the extraction transaction, the hash-chained `approved` event (system actor, `matchScore`, `threshold`, `exactRef`, `orderId`, `flagCodes`), `decidedBy` system, `cmr.approved` (no `cmr.needs_review`) and, through the kernel, `Order.podStatus`.
- Kernel guard replaced: a system approval needs an `autoApproval` claim that `lib/cmr/auto-approve-guard.ts` re-checks against the plan (system actor, record PROCESSING, configured threshold, one `approved` event as system, projection APPROVED/system, rule re-run on the projection). Every other non-office approval still throws. `approval-guard.test.ts` covers each refusal and the allowed path.
- A system approval is reopened like a clerk approval (SPEC 24.9): changed value, changed order, or any hard-stop flag gives `reopened` (`previousDecidedBy: system`) and `cmr.needs_review`.
- Back office (EN, DE): chip "Approved automatically, match NN %" in the inbox and on the record page, explanation line, decision row, KPI "Approved automatically today". API docs and OpenAPI text say `podStatus` APPROVED means approved by a clerk or by the rule; `cmr.approved` carries `decidedBy` and, for the system, `matchScore`.
- Tests: unit (`auto-approve.test.ts`: 0.80 approves, 0.79 does not, each hard stop blocks, guard), integration (`auto-approve.test.ts` through the real pipeline and kernel, `approval-guard.test.ts`, KPI), legacy integration suites pinned to the clerk flow with `AUTO_APPROVE_MIN_MATCH=2`. E2E: the shared server runs with auto approval off (existing specs unchanged); `pnpm test:e2e:auto` runs `auto-approve.spec.ts` with the default threshold.
- Verified (local): `pnpm lint` and `pnpm typecheck` clean; `pnpm test` 124 files, 1433 tests passed (unit and integration against Docker Postgres); Playwright (Pixel 7): scan-pod-clean, office-review, kpi-inbox, api-v1, demo-reset 16 passed, `pnpm test:e2e:auto` 1 passed. The other e2e specs and the iPhone SE project were not re-run (they only see the unchanged clerk flow).
- Open: the 0.80 threshold is the user's choice and not calibrated on real documents; the score proves agreement with the order, not that every other field was read correctly (`LOW_CONFIDENCE` and `EXTRACTION_PARTIAL` do not stop an approval, to be confirmed by the team); the demo reset now seeds records through the same rule, so clean ones land APPROVED (`AUTO_APPROVE_MIN_MATCH=2` on the instance shows the all-clerk flow); `docs/DEMO.md` wording was adjusted, check it against the pitch script in `pitch/`; a legacy record APPROVED by the system before 2026-11-03 would now be treated as a valid system approval (none exists on the hosted instance after a demo reset).


## 2026-12-02: pitch delivery A.I.R. Distillations to Sarajevo, forced mock, load test (SPEC 24.16, quick task 261202-pit)

Preparation for the dry run of 2026-12-03 (pitch 2026-12-09). The room acts out one delivery and everybody sends a photo of the printed CMR at once.

- Order `DSV-RD-2026-100011` (`prisma/seed-data/pitch-orders.ts`, seeded after the ten SPEC 19 orders): real shipper A.I.R. Distillations (public address), driver Moritz Klement, invented consignee in Sarajevo, 10 crates. Documented exception to principle 7 (CLAUDE.md), kept out of `fixtures/cmr-images/` so no eval run can send it to a model.
- `MOCK_FORCE_SCENARIO=pitch-air-distillations` (mock mode only): every upload returns `fixtures/pitch/pitch-air-distillations.expected.json`. The record matches the order by its printed reference (score 1.00) and is approved by the system; later records for the same order are flagged `DUPLICATE_SUSPECTED` (user decision: keep the check).
- Printable CMR: `pnpm fixtures:pitch` writes `pitch/cmr-air-distillations.png` and `.pdf` (box 24 signed and stamped, order sticker in box 18, driver name in box 23).
- `RATE_LIMIT_MULTIPLIER` scales the per-IP limits of the upload and of the public lookups (a room on one Wi-Fi shares one IP); `DEMO_SEED_RECORDS=false` makes the demo reset leave the inbox empty. `render.yaml` and `.env.example` list them; the hosted service must be changed by hand (dashboard).
- `pnpm load:capture` (`scripts/load-test-capture.ts`): N concurrent unique ~1 MB uploads, then polls every record. Local result against a production build with a 384 MB heap and mock latency 800 ms: 30 simultaneous uploads all HTTP 201 in 3.8 s (median 2.9 s including the test's own image generation), all processed after about 35 s (the extract queue runs one job at a time), 2 approved and 28 flagged as possible duplicates. The route column says "print required" for Antwerpen to Sarajevo (Bosnia and Herzegovina is not an e-CMR Protocol party in the rules file).
- Tests: `pnpm test` 126 files, 1438 tests passed (unit and integration, Docker Postgres); order-count assertions moved from 10 to 11 in `seed`, `demo-reset` and `demo-reset-route`; new `mock-force.test.ts` and `seed-records-switch.test.ts`. `pnpm lint` and `pnpm typecheck` clean.
- Not done here: the hosted Render instance and its database were not touched (needs the dashboard settings in `docs/DEMO.md` and a demo reset by the admin); the load test was not run against Render; the e2e (Playwright) suite was not re-run.
- Open: with a burst the duplicate check can approve a few early records (it only sees records whose extraction has finished); the 4 pre-processed demo records only come back when `DEMO_SEED_RECORDS` is true.

## 2026-12-05: pitch archive records for search and audit, route column removed (SPEC 24.17, quick task 261205-arc)

User request for the pitch of 2026-12-09: records already in the database to show search while they are audited; the route column leaves the records list.

- `prisma/seed-data/archive-records.ts`: 16 invented deliveries over the last 27 days (orders `DSV-RD-2026-100201` to `-100216`, "Test" company names, 12 countries, different plates, goods and drivers). `lib/demo/seed-archive.ts` builds them through the product's own code (createCmr, extraction pipeline, decision step, office approve/reject/edit); only the reading (mock client, `mock/pitch-archive`) and the timestamps (seed-only clock `withSeedClock`) are staged. Photos are the generic fixture images with a "Sample image, not this consignment" strip (unique bytes, so no duplicate flags).
- Outcome: 9 approved automatically (one with reservations at loading), 3 approved by a clerk (delivery reservations with a note; weight corrected; order reference corrected after an automatic approval, which reopened it), 1 rejected (box 24 not signed), 3 open (delivery reservations, missing signature, weight mismatch). All 16 hash chains verify.
- `DEMO_ARCHIVE_RECORDS=true` makes the admin demo reset build them (default false; `render.yaml` sets true for the pitch); `pnpm pitch:archive` does it locally (needs `pnpm db:seed`, idempotent). `createCmr` got `enqueue: false` for this seeder.
- Records list: route verdict column and `RouteChip` removed (verdict stays on the Route tab and in the API); the free-text search also matches the delivery city (placeholder EN and DE updated).
- Tests: new `tests/unit/demo/seed-archive.test.ts` and `tests/integration/seed-archive.test.ts`; `inbox-query.test.ts` (city search, no routeVerdict), e2e `kpi-inbox` and `route-tab` no longer expect the route chip in the list.
- Not done here: the hosted Render instance (set `DEMO_ARCHIVE_RECORDS=true` in the dashboard, redeploy, then Demo reset); the Playwright suite was not re-run.

## 2026-12-07: the Flags tab shows the flagged fields

- Each flag on the record page now lists the fields it is about, with value, confidence, source and the edit pencil: reservations (noted, text, countersignature or English translation), box 24 (signature, stamp, date), "differs from order" (plus the value on the order), low confidence (every shaky field), order not found or only suggested (the printed order reference). Flags about the whole document (duplicate, photo quality, reading failed or partial, not a CMR) have no field.
- `lib/validation/flag-fields.ts` (pure, derived from the stored flag, so existing records get it too); `FlagsTab` is now a client component; `FieldRow` takes a `scope` so the second rendering has its own ids.
- Verified: typecheck, lint, 1017 unit tests, e2e `office-edit-verify` and `office-review` on Pixel 7 (10 passed), two archive records checked in the browser.
