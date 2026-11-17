# Phase 3: Live extraction, hardening and demo (pitch scope, Module B) - Research

**Researched:** 2026-11-17
**Domain:** OpenRouter free vision models behind an existing `ExtractionClient`, record/replay fallback, scoped service worker on Next 16, CSP and rate limits, axe-core accessibility checks, NL/PL i18n, admin demo reset on Render Free
**Confidence:** MEDIUM-HIGH. Registry, OpenRouter catalogue, Serwist source and the whole codebase were checked today. Nothing about real model accuracy or latency could be measured (no `OPENROUTER_API_KEY` on this machine, no phones, WebKit not installed).

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Live model and eval**
- **D-01 (user, 2026-11-17):** **No Anthropic/Claude models.** The extraction model is a **free OpenRouter vision model** (prototype for a university project). This overrides the STACK.md recommendation of `anthropic/claude-sonnet-5`. The model is still chosen via `EXTRACTION_MODEL` (CLAUDE.md fixed decision: user-chosen slug, no `~...-latest` alias, no hard-coded model).
- **D-02:** **Compare three candidates and pick by eval table:** `google/gemma-4-31b-it:free`, `nvidia/nemotron-3.5-super-vl:free`, `particle-ai/particle-1:free` (all vision input, `tools` and `tool_choice` supported per OpenRouter `/models` on 2026-11-17; research must re-verify with `pnpm check:model` and `/models/{slug}/endpoints`). Do not use `openrouter/free` (a router that varies the model per call, breaks eval reproducibility). The winner is locked in `EXTRACTION_MODEL`. Other free vision slugs seen: `inclusionai/ling-3.2-flash:free`, `thinkingmachines/inkling-2-small:free` (no `tool_choice`), `dots-studio/dots-3-note-preview:free`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`, `google/gemma-4-26b-a4b-it:free`; fall back to these only if all three fail.
- **D-03:** **Stay at zero OpenRouter credit.** The free cap is about 20 requests/min and about 50 requests/day. The eval run is spread over two or more days (about 13 images per model, count retries and the 3.5 s spacing already in `scripts/eval-extraction.ts`). No $10 credit purchase.
- **D-04 (data policy):** **Free-tier slugs are allowed.** Free endpoints may log prompts, therefore **only invented fixtures and printed invented CMRs are ever sent** (docs/PRIVACY.md D-03 rule stays). The existing client default `provider.data_collection=allow` for free slugs applies; `PRIVACY.md` must state this plainly for the pitch.
- **D-05 (test images):** Besides the 10 generated fixtures, make **at least six phone photos of printed invented CMRs** (print the generated fixtures, fill some by hand, photograph with real phones, vary light and angle). They serve two purposes: live eval with real handwriting and blur, and **calibrating the client blur/brightness thresholds** (still uncalibrated per Phase 1 note and FR-B-06). Nothing real is ever photographed or committed.
- **D-06 (accuracy bar):** **Hard gate on safety fields only:** zero false signatures on the negatives and unsigned PODs (`not-a-cmr`, `pod-unsigned-100004`, other negatives) and the DSV order reference found on typed fixtures. All other fields are reported honestly in the `pnpm eval:extract` table (typed vs handwritten) with no open-ended prompt tuning. A model that fails the safety gate is dropped and the next candidate is tried.
- **D-07 (demo fallback):** Add a **recorded real-model replay mode**: the model's actual raw responses for the demo fixtures are saved once (from the live eval or a record script) and replayed through the normal parser and pipeline, so a stalled live call still shows real model output. It is a new `ExtractionClient` implementation next to mock and live (CLAUDE.md fixed decision allows swapping behind the interface; record the new mode in SPEC and `.env.example`, for example `EXTRACTION_MODE=replay`). Recorded responses are safe to commit because they come from invented fixtures. The env switch (mock or live) stays as the second line of defence.
- **D-08:** NFR-01 stays: median capture-to-extracted under 30 s, p95 under 60 s for a 2-page CMR, **measured and reported**; free models may miss it. Per-record extraction latency is logged (NFR-08, pino). If a free model cannot meet it, the table says so honestly instead of changing the target.

**Translations and accessibility**
- **D-09 (user):** **NL and PL cover driver-facing screens only:** capture flow, arrival page, status page, verify page and the QR sheet. The office stays EN and DE (EN and DE must be complete everywhere).
- **D-10 (user, amends NFR-05 and ROADMAP criterion 3):** NL and PL are **translated by Claude with no human check**. The "spot-checked" wording is dropped from NFR-05 and the success criterion; docs and the pitch state plainly that NL and PL are machine-translated and not reviewed by a native speaker. Planner must update REQUIREMENTS.md NFR-05 and ROADMAP criterion 3 accordingly.
- **D-11:** Accessibility is verified by an **automated axe-core check in Playwright on each driver screen** (fails on WCAG AA contrast and label problems) plus a Playwright assertion that interactive elements are at least 48 px and the base font is 18 px, with one primary action per screen. A manual pass fixes what these find.
- **D-12 (amends ROADMAP criterion 2):** **Lighthouse mobile is reported, not a hard gate.** Run it on the deployed Render URL, record the score in docs, fix cheap wins (image sizes, caching, unused code). Render Free cold starts and CPU make 80 uncertain, so it does not block the phase.

**Pitch day setup**
- **D-13 (dates from the user, 2026-11-17):** **First test run: 2026-12-02. Final presentation: 2026-12-09.** Phase 3 must be demo-ready for the test run, which leaves about 15 days from today; the rest until 12-09 is for fixes found in the test run and rehearsal. The creation date of the free Render Postgres was never recorded (`docs/DEPLOY.md` section 4 still says "pending"); Phase 1 deployed between 2026-11-03 and 2026-11-10, so it expires between about 2026-12-03 and 2026-12-10, i.e. **right at the test run and possibly before the presentation**. Plan: read the real creation date in the Render dashboard first and record it in DEPLOY.md and PROGRESS.md; then **recreate the database on 2026-12-03 or 12-04, right after the test run** (new expiry about 2027-01-02, covers 12-09) and re-seed the demo records. If the dashboard shows an expiry before 12-02, recreate before the test run instead. The new capture-link and arrival QR tokens change on recreate, so reprint any QR sheets afterwards.
- **D-13a (schedule constraints from D-13):** the live model comparison (about 50 requests/day cap, three models over at least two days), the printed-CMR phone photos, the real-device checks (Android and iPhone) and the Render env set-up (`EXTRACTION_MODEL`, `EXTRACTION_MODE`, replay recordings) must finish before 2026-12-02. The planner orders work so the replay recordings and the pre-processed demo records exist before the test run.
- **D-14:** **Hosting stays Render Free plus keep-alive** (web service + free Postgres, Frankfurt). Warm the service up before the pitch; keep the existing keep-alive pinger and GitHub workflow running. No paid tier.
- **D-15:** **The demo opens with the arrival QR code** (SPEC 24.12): truck arrives, driver scans its individual `/a/<token>` QR (terminal and gate shown), takes one picture after the consignee signs, clerk sees it in Needs review and approves. The pitch demo script is SPEC section 21 steps 1-3, 5, 6 rewritten around this opening; step 4 (Module A) is out. Document the final script in `docs/` (for example `docs/DEMO.md`) and note it in SPEC.
- **D-16:** **Demo reset: existing `pnpm db:reset-demo` plus an admin-only reset button in the office** that triggers it from the hosted app without a terminal, and seeds the pre-processed demo records (real model output via replay or earlier live runs) so the inbox is never empty. The button must be admin-only, CSRF-protected, behind `ALLOW_DEMO_RESET=true` and a typed or explicit confirmation, because the reset truncates records with immutability triggers disabled. Webhook subscriptions, API keys, capture links and office users survive as in the current script.

### Claude's Discretion
- **Security and privacy defaults (NFR-06, NFR-07):** not discussed; follow SPEC section 15 and NFR-06 wording: random expiring tokens, rate and size limits (several already exist), CSP and security headers via `next.config.ts` (allow Scalar on `/api-docs`; no map tiles needed because the Leaflet map is deferred), hashed API keys (done), retention config, `docs/PRIVACY.md` updated for the free-model data policy, EU hosting, geo consent and retention.
- **Offline shell scope (NFR-03):** not discussed; roadmap default is a service worker caching the app shell for `/s/*` only, token pages never cached, offline queue stays in the page context (iOS has no Background Sync). Whether the arrival page `/a/<token>` also gets the shell is the planner's call (SPEC 24.12 says it has no service worker today); do not widen scope if it adds risk. STACK.md recommends `@serwist/turbopack` with `next build --webpack` + `@serwist/next` as the escape hatch.
- **Real-device matrix (NFR-02):** use the phones the team has; at minimum one Android Chrome and one iPhone Safari 16+ for camera capture, with results recorded in docs. Which devices are available was not discussed.
- Exact tool-choice mode per model (`forced` vs `auto`), prompt wording, eval report layout, replay file format and location, file layout of the new mode, axe rule set, CI wiring for the four e2e scenarios (SPEC section 20 nos. 1, 2, 5, 6).

### Deferred Ideas (OUT OF SCOPE)
- Paid OpenRouter credit or a paid model for better accuracy (user chose zero credit)
- Paid Render tier for the pitch week
- Human review of NL and PL translations
- NL and PL for the office screens
- Offline shell for `/a/<token>` if it is not trivial (planner's call, otherwise later)
- Module A items: `/c/*` offline shell, e2e scenarios 3 and 4, demo step 4, FR-P-02 PDF cover page (Phase 4)
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| NFR-01 | Median capture-to-extracted < 30 s, p95 < 60 s (2 pages); driver pages Lighthouse mobile >= 80 (reported only, D-12) | Section 1 (free-model client changes, timeout and queue-expiry mismatch, retry amplification, latency report script), Section 7 (Lighthouse via `npx lighthouse@13.6.0`) |
| NFR-02 | Chrome Android >= 2021 and iOS Safari 16+, camera tested on both | Section 7 (Playwright WebKit/iPhone project, CI install), Validation Architecture (human device checkpoints) |
| NFR-03 | Service worker caches app shell for `/s/*`; token pages never cached; offline queue | Section 3 (Serwist source facts, thin shell question, defaultCache hazards, spike) |
| NFR-04 | 48 px targets, 18 px base font, WCAG AA, one primary action per screen | Section 5 (axe usage, 48 px / font assertions, existing `text-sm` violations) |
| NFR-05 | EN+DE complete, NL/PL machine-translated (D-10 amendment, driver scope D-09), legal labels from one module with forbidden-phrase test | Section 6 (exact missing key counts, parity and plural tests, NL/PL forbidden phrases) |
| NFR-06 | Random expiring tokens, rate limits, upload limits, CSP, hashed API keys, secrets in env | Section 4 (header set, CSP string, rate-limit and expiry gap table) |
| NFR-07 | EU hosting, geo only with consent, retention config, PRIVACY.md (OpenRouter data policy) | Section 4 (PRIVACY.md update list; no geolocation code exists) |
| NFR-08 | Structured logs (pino), per-record extraction latency log | Section 1 (what is logged today, what is missing) |
| NFR-09 | TS strict, lint, typecheck, unit + e2e (scenarios 1, 2, 5, 6) in CI | Section 7 (scenario to spec map, CI gaps) |
</phase_requirements>

## Summary

The codebase is further along than the roadmap text suggests: the live client, boot check, parser, salvage, eval script, demo-reset script, DE catalogue (790 of 790 keys), rate limiters for upload/login/API/contact, hashed API keys, `defineRoute` with CSRF and admin auth, and all four e2e scenarios already exist. Phase 3 is therefore mostly **adaptation and hardening**, not new architecture. The five real risks are: (1) free-model behaviour is unmeasured and the 50 requests/day cap interacts badly with the current retry stack (worst case 4 model calls per record from in-process retry times pg-boss retry, more with the sweeper); (2) the **client always re-encodes photos through a canvas**, so the bytes the server receives never equal the fixture file, which decides how replay can key recordings; (3) a scoped service worker on Next 16 is feasible but `SerwistProvider` defaults (`cacheOnNavigation: true`, `reloadOnOnline: true`) and Serwist's `defaultCache` would cache token pages, API GETs and office HTML and reload the page on reconnect, all of which contradict NFR-03 and the offline queue; (4) the free Render Postgres **expires 2026-12-03 per `docs/PROGRESS.md` (created 2026-11-03)**, one day after the first test run, so CONTEXT D-13's "recreate on 12-03 or 12-04" is too late; (5) NL/PL need 199 new keys (not 790) and the forbidden-phrase test has no NL/PL phrases.

All three candidate models report `tools`, `tool_choice` with `function` and `required` support on their single OpenRouter endpoint today, so `EXTRACTION_TOOL_CHOICE=forced` is the first thing to try for all three. Free limits are 20 requests/min and 50 requests/day below 10 purchased credits, shared by the whole account (extra keys do not help). `particle-ai/particle-1:free` is described by OpenRouter as a text-coding model post-trained on DeepSeek V4.1 Flash while listing image input, so treat its vision as unproven until one real call works.

**Primary recommendation:** Do the live client/eval/recording work first (it is gated by the daily cap and by the user's key and phones), build replay keyed by explicit scenario, filename stem, exact sha256 and a small perceptual hash (miss means a visible failure, never an invented value), implement the service worker as a custom-strategy Serwist build with `cacheOnNavigation={false}` and `reloadOnOnline={false}` after a time-boxed spike with the `next build --webpack` escape hatch, and move the DB recreation to the evening of 2026-12-02 or earlier.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Vision extraction call, retries, rate-limit handling | API / Backend (pg-boss worker in the web process) | Database (record state) | Key and model choice are server-side; the model call must stay outside any transaction (existing T-01-36) |
| Replay recordings and index | API / Backend (fs read, `fixtures/recordings/`) | CDN / Static — no | Server reads files like mock mode does; nothing is served to browsers |
| Photo preprocessing, quality gate, offline queue | Browser / Client | — | Already in `lib/client/*`; canvas re-encode is why replay cannot key on raw bytes |
| Service worker (shell cache for `/s/*`) | Browser / Client | Frontend Server (serves `/serwist/sw.js` with `Service-Worker-Allowed: /`) | SW is a browser feature; Next route handler only serves the bundle |
| CSP and security headers | Frontend Server (`next.config.ts` `headers()`) | — | Static header set; nonce CSP would force dynamic rendering for every page |
| Public-endpoint rate limits, token expiry | API / Backend | Database (expiry columns) | In-memory limiter is enough for one Render instance |
| Admin demo reset | API / Backend (`office:admin` route) | Database | Truncation with triggers disabled must run server-side next to the DB |
| i18n catalogues (NL/PL driver scope) | Frontend Server (next-intl request config) | Browser | Catalogue merge over EN already gives the fallback |
| Accessibility and e2e verification | CI / test tier (Playwright) | — | axe runs against the production build |

## Standard Stack

### Core (already installed, no change)
| Library | Version | Purpose | Note |
|---------|---------|---------|------|
| next | 16.4.4 | App Router, `headers()` for CSP | `[VERIFIED: package.json]` |
| @playwright/test | 1.64.1 | e2e, devices list incl. `iPhone SE`, `iPhone 14` to `iPhone 17` | `[VERIFIED: node_modules devices]`; only chromium-1248 browser installed locally |
| vitest | 5.0.5 | unit and integration | `[VERIFIED: package.json]` |
| sharp | 0.35.5 | image decode on the server; use it for the perceptual hash | `[VERIFIED: package.json]` |
| next-intl | 4.14.9 | cookie locale, EN-merged fallback in `i18n/request.ts` | `[VERIFIED: codebase]` |

### New (devDependencies unless stated)
| Library | Version | Purpose | Why |
|---------|---------|---------|-----|
| `serwist` + `@serwist/turbopack` | pin **9.5.13** (both, exact) | Scoped service worker on Next 16 (Turbopack) | 9.5.14 and 9.5.15 were published 2026-11-16/17, **younger than pnpm 12's default 24 h `minimumReleaseAge`**, so `pnpm add` would refuse or pick older. 9.5.13 is from 2026-10-04. `[VERIFIED: npm registry]` |
| `esbuild` | `~0.28.2` (devDependency, exact minor) | Peer of `@serwist/turbopack`; it bundles `sw.ts` at `next build` | Already present as a transitive dependency (`esbuild@0.28.2` in `.pnpm`), but pnpm's strict layout needs a direct entry for the route handler's `import("esbuild")`. Has an `install.js` postinstall (standard, esbuild is already approved in `pnpm-workspace.yaml allowBuilds`). `[VERIFIED: npm registry, pnpm-workspace.yaml]` |
| `@axe-core/playwright` | **4.14.0** | WCAG checks in Playwright | Published 2026-10-15; peer `playwright-core >= 1`, engine node >= 22.12 (we run 24.22). Depends on `axe-core ~4.14.0`; axe-core 4.14.1 is from 2026-11-16 (inside the 24 h window), pnpm will resolve 4.14.0. `[VERIFIED: npm registry]` |
| `lighthouse` | **13.6.0**, run with `npx lighthouse@13.6.0`, do NOT add as a dependency | Mobile Lighthouse on the deployed URL | Published 2026-10-27, engine node >= 22.19. Use Playwright's chromium via `--chrome-path`. `[VERIFIED: npm registry]` |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `@serwist/turbopack` | `@serwist/next` 9.5.x + `next build --webpack` | Escape hatch if the spike fails (STACK.md). `@serwist/next` needs `@serwist/cli` peer and a webpack build; Render build memory is already tight (1536 MB heap for build). |
| `npx lighthouse` | PageSpeed Insights API | Without an API key the shared quota is exhausted (`429 Quota exceeded` verified today). Needs a free Google Cloud key. |
| Perceptual-hash package | 20-line `sharp` dHash | A new dependency for 20 lines is not justified (supply-chain gate). |

**Installation (after the human-verify gate below):**
```bash
pnpm add -D --save-exact serwist@9.5.13 @serwist/turbopack@9.5.13 esbuild@0.28.2 @axe-core/playwright@4.14.0
pnpm exec playwright install --with-deps webkit   # CI and locally, for the iPhone project
```

**Version verification:** `npm view <pkg> version time` run 2026-11-17 for all packages above. `@serwist/turbopack` 9.5.15 is `latest` but too new for the pnpm release-age gate.

## Package Legitimacy Audit

`slopcheck` could not be installed (`pip install` was denied by the sandbox), so per the protocol **every package below is tagged `[ASSUMED]` and the planner must gate the install behind one `checkpoint:human-verify` task**. Registry evidence gathered with read-only `npm view` and the npm downloads API is listed so that checkpoint is quick.

| Package | Registry | Age | Downloads (last week) | Source Repo | postinstall | slopcheck | Disposition |
|---------|----------|-----|-----------------------|-------------|-------------|-----------|-------------|
| serwist | npm | created 2024-04 | about 1.07 M | github.com/serwist/serwist | none | unavailable | Approved pending human-verify `[ASSUMED]` |
| @serwist/turbopack | npm | created 2025-07 | about 250 k | github.com/serwist/serwist | none | unavailable | Approved pending human-verify `[ASSUMED]` |
| @axe-core/playwright | npm | created 2021-06 | about 25 M | github.com/dequelabs/axe-core-npm (Deque Labs maintainers) | none | unavailable | Approved pending human-verify `[ASSUMED]` |
| axe-core (transitive) | npm | 2015 | n/a | github.com/dequelabs/axe-core | none | unavailable | Approved pending human-verify `[ASSUMED]` |
| esbuild | npm | 2017 | transitive, already installed | github.com/evanw/esbuild | `node install.js` (known, binary check) | unavailable | Already present; add direct devDependency `[ASSUMED]` |
| lighthouse (npx only) | npm | long-standing | n/a | github.com/GoogleChrome/lighthouse | none | unavailable | Not installed into the repo |

**Packages removed due to slopcheck [SLOP]:** none (slopcheck did not run).
**Packages flagged [SUS]:** none by evidence; all gated only because the tool was unavailable.

## Architecture Patterns

### System Architecture Diagram

```
 Phone (browser)                         Render Free web service (Node 24, one instance)                 External
 ───────────────                         ────────────────────────────────────────────────                ────────
 /a/<token> or /s/<token>  ──GET──►  Next App Router thin shells (no token in HTML)
   │  SW (scope "/", only /s/* and /a/* routes handled; /api never cached)
   │  preprocess (canvas re-encode ≤2400 px) ──► idb queue ──POST /api/internal/captures──►
   │                                                      │ rate limit (IP) → Content-Length → token → size/magic bytes
   │                                                      ▼
   │                                              createCmr (kernel) ─► pg-boss `extract` queue
   │                                                                          │
   │                                         getExtractionClient() by EXTRACTION_MODE
   │                                          ├─ mock    → fixtures/*.expected.json
   │                                          ├─ replay  → fixtures/recordings/<set>/  (scenario | stem | sha256 | dHash)  NEW
   │                                          └─ live    → OpenRouter free slug ──────────────────────────► openrouter.ai
   │                                                  (429 → classified, no blind retry; 400 → logged)             (20/min, 50/day)
   │                                                      ▼
   │                                          parseCompletion (tool call → JSON-in-content salvage NEW) → decideInTx → NEEDS_REVIEW
 Office (admin) ─POST /api/internal/office/demo-reset (admin, Origin, ALLOW_DEMO_RESET, typed RESET) NEW
   └─► lib/demo/reset.ts: lock → truncate with triggers off → purge jobs (in-process boss) → runSeed → replay-seed N demo records
```

### Recommended Project Structure (new or changed)
```
lib/extraction/replay.ts            # ReplayExtractionClient (+ pure resolveRecording, dhash)
lib/extraction/recordings.ts        # read/write index, sanitise slug dir, shared by replay + record + eval
lib/extraction/index.ts             # env switch adds 'replay'
lib/demo/reset.ts                   # extracted core of scripts/demo-reset.ts (script re-exports for the existing test)
lib/demo/seed-records.ts            # createCmr + runExtraction({client: replay forced scenario}) for demo records
app/api/internal/office/demo-reset/route.ts
app/(office)/admin/demo/page.tsx + components/office/DemoResetPanel.tsx
sw/sw.ts + tsconfig.sw.json         # outside app/ so the main tsc does not mix DOM and webworker libs
app/serwist/[path]/route.ts         # createSerwistRoute
public/icons/*.png                  # generated by scripts/make-icons.ts (sharp), neutral logo
fixtures/recordings/<slug>/index.json + <stem>.json
fixtures/phone-photos/*.jpg + *.expected.json   # printed invented CMRs only, resized to ≤2400 px
tests/e2e/a11y-driver.spec.ts, offline-shell.spec.ts, security-headers.spec.ts
tests/unit/i18n-parity.test.ts
docs/EVAL.md, docs/DEMO.md, docs/PERF.md
```

### Pattern 1: Replay client behind the same interface
**What:** `ExtractionClient.mode` widens to `'mock' | 'live' | 'replay'`; `getExtractionClient()` maps `EXTRACTION_MODE`; the response keeps the recorded `raw` body byte for byte so `parseCompletion`, `rawSha256`, the audit event and the projection are identical to a live run.
**Resolution order** (first hit wins, a miss throws `ExtractionTransportError('no recording for this image')`, which becomes a visible EXTRACTION_FAILED record and never an invented answer, CLAUDE.md principle 3):
1. `req.scenario` (explicit stem; used by the reset-seeding code and by `?mock=` style hints)
2. file-name stem of page 1 (same `stemOf` as mock; only helps API/script uploads, the phone keeps the name of the camera file)
3. exact sha256 of page-1 bytes against `index.json` (works for the smoke script and any raw upload)
4. 64-bit dHash of page 1 (sharp `resize(9,8,{fit:'fill'}).greyscale().raw()`), nearest recording with Hamming distance <= 10 (survives the client canvas re-encode of a *file*; it will NOT survive a photograph of a printed page)
**Why not sha256 alone:** `lib/client/preprocess.ts` always draws to a canvas and `toBlob('image/jpeg', 0.85)`, even for 1240x1754 fixtures that are already under the 2400 px cap. Bytes differ per browser engine and version `[VERIFIED: codebase, fixtures are 1240x1754]`.
**Honesty:** write `provider: 'replay:' + recorded provider` and keep the recorded `model`; add `replay: true` to the stored `extraction` projection and the `extracted` event payload, and show "recorded response" nowhere to drivers but in the office record header chip (so a reviewer is never misled).
**Latency:** sleep `min(recorded latency, REPLAY_LATENCY_MS default 1500)`, report the sleep as `latencyMs`, and keep the recorded value in the recording metadata.

### Pattern 2: Recording file format
```
fixtures/recordings/<slug-dir>/index.json
{ "model": "google/gemma-4-31b-it:free", "toolChoice": "forced", "recordedAt": "2026-11-2x",
  "entries": { "pod-clean-100002": { "file": "pod-clean-100002.json", "sha256": "<hex>", "dhash": "<16 hex>",
              "latencyMs": 8123, "provider": "Google AI Studio", "usage": {...} } } }
fixtures/recordings/<slug-dir>/<stem>.json   # the chat-completion body exactly as received (raw)
```
`slug-dir` = slug with `/` and `:` replaced by `__` (path-traversal safe; validate with `/^[a-z0-9._-]+$/i`). Replay set = `EXTRACTION_REPLAY_SET` env, default the sanitised `EXTRACTION_MODEL`, else `default`. Written by `pnpm eval:extract --record` (and a thin `pnpm record:extraction` alias), so the eval run that picks the winner also produces the recordings and **no model call is spent twice**. Only successful parses are recorded; keep `reasoning` fields as received (they only exist for invented fixtures).

### Pattern 3: Scoped, custom-strategy service worker (see Section 3 for the facts)

### Anti-Patterns to Avoid
- **`defaultCache` from `@serwist/turbopack/worker`:** in production it caches same-origin HTML, RSC payloads, **all `/api/*` GETs (NetworkFirst, 24 h)** and every other same-origin request. That caches capture-link lookups, status polls and office pages. Write an explicit list instead. `[VERIFIED: serwist 9.5.15 dist/index.worker.mjs]`
- **`<SerwistProvider>` defaults:** `cacheOnNavigation` defaults to `true` (messages the SW `CACHE_URLS` with `window.location.pathname` on every navigation, i.e. caches `/s/<token>`) and `reloadOnOnline` defaults to `true` (`location.reload()` on every `online` event, which would wipe a half-built capture on reconnect). Set both to `false`. `[VERIFIED: serwist 9.5.15 dist/index.react.mjs]`
- **Blind pg-boss retry on a 429:** `retryLimit: 1` with `retryDelay` 0 re-fires immediately and burns the daily cap.
- **Sending a client-chosen scenario in replay or live mode:** keep `acceptMockScenario` mock-only; in replay mode the scenario is only used by server-side seeding code.
- **Putting `sw.ts` under `app/` or leaving it in the root `tsconfig.json` include (`**/*.ts`):** DOM and webworker libs conflict in one program. Put it in `sw/`, exclude it from `tsconfig.json`, add `tsconfig.sw.json`, and chain `tsc -p tsconfig.sw.json` into `pnpm typecheck`.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Service worker bundling and routing | Hand-written `public/sw.js` | Serwist `Serwist` class + `createSerwistRoute` | Route matching, cache expiration, versioning; the route handler already sets `Service-Worker-Allowed: /` |
| Accessibility scanning | Own contrast calculator | `@axe-core/playwright` | WCAG tags, contrast with real computed styles |
| CSP | `proxy.ts` with nonces | Static `headers()` entry with `'unsafe-inline'` | Next documents it; a nonce CSP forces dynamic rendering of every page and `proxy.ts` buffers request bodies (STACK.md) |
| Canonical JSON for `rawSha256` | New hasher | existing `dataHash` / `sha256Hex` in `lib/audit/canonical.ts` | already used by the pipeline |
| Lighthouse harness | Custom perf script | `npx lighthouse@13.6.0` | One command, JSON output |
| Reset core | Re-implement truncation | Move `truncateCaptured`/`RESET_TABLES`/`purgeJobs` logic into `lib/demo/reset.ts`, keep `scripts/demo-reset.ts` re-exporting so `tests/integration/demo-reset.test.ts` keeps passing | One code path for script and button |

**Key insight:** the only things worth writing are small and pure: replay resolution + dHash, a JSON-in-content salvage in `parse.ts`, the NL/PL parity test, an `expectTargets48` helper, and the reset orchestration.

## 1. Free OpenRouter candidates (verified live 2026-11-17)

Queried `https://openrouter.ai/api/v1/models` (474 models) and `/models/{slug}/endpoints` for each slug. Every candidate has exactly **one endpoint**. `[VERIFIED: openrouter.ai/api/v1]`

| Slug | Provider (endpoint tag) | Input | Context / max completion | `supports_tool_choice` | Reasoning | Uptime | Created |
|------|------------------------|-------|--------------------------|------------------------|-----------|--------|---------|
| `google/gemma-4-31b-it:free` | Google AI Studio (`google-ai-studio`) | text, image, video | 262 144 / 32 768 | none, auto, required, function all true | `mandatory:false, default_enabled:false` | 100 % (1 d) | 2026-04-02 |
| `nvidia/nemotron-3.5-super-vl:free` | Nvidia (`nvidia`) | text, image, video | 1 000 000 / 131 072 (max prompt 868 928) | all true; also `structured_outputs` | `mandatory:false`, enabled by request | 100 % | 2026-10-15 |
| `particle-ai/particle-1:free` | Particle AI (`particle-ai/us`) | text, image | 1 048 576 / 131 072 | all true; `reasoning_effort` supported | **default enabled, default effort `high`** | 100 % (1 d 99.4 %) | 2026-10-28 |

Other free vision slugs still listed with `tools`+`tool_choice`: `inclusionai/ling-3.2-flash:free` (hybrid reasoning, created 2026-11-13), `dots-studio/dots-3-note-preview:free` (**expiration_date 2026-12-31**), `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`, `google/gemma-4-26b-a4b-it:free`; `thinkingmachines/inkling-2-small:free` has no `tool_choice` (matches CONTEXT). None of the three candidates has an `expiration_date`.

**Tool-choice mode:** all three advertise `function: true`, so start with `EXTRACTION_TOOL_CHOICE=forced` (fewest "no tool call" failures); fall back to `auto` only on an HTTP 400 about `tool_choice` or on an empty `tool_calls`. Each mode run costs the same calls, so decide on the first 2 to 3 images, not on the whole set. Unknown: whether a provider silently ignores a forced choice while reasoning is on (particle-1 is DeepSeek-derived with thinking default on). `[ASSUMED]`

**Caveats found:**
- `particle-1` is described as "a token-efficient agentic coding model ... post-trained on DeepSeek V4.1 Flash" yet lists image input. Treat vision as unproven; run the smoke call (below) before spending the eval set on it. `[VERIFIED: model description]`, conclusion `[ASSUMED]`.
- Gemma runs on Google AI Studio's free tier; its own upstream quota may 429 before OpenRouter's 50/day. `provider_code` appears in the 429 metadata. `[CITED: openrouter.ai/docs/api-reference/limits]`
- The OpenRouter account has **separate privacy settings for paid and free models** (`[CITED: openrouter.ai/docs/guides/privacy/logging]`); if the free-model setting is off, requests can fail to find an endpoint. This is a human setup step (Open Question 2).
- The wire tool schema is 6.4 KB, 70 properties, contains `$schema`, `type: ["string","null"]` arrays and `anyOf` `[VERIFIED: wireJsonSchema() run locally]`. Provider-side function-calling dialects (especially Google's) may reject some of it with a 400. The first live call will show; keep a "lenient dialect" option in mind (strip `$schema`, replace `type:[X,"null"]` by `type:X` plus `nullable:true`) but do not build it before a 400 proves the need. `[ASSUMED]`

**Free limits `[CITED: openrouter.ai/docs/api-reference/limits]`:** models ending in `:free`: **20 requests/min, 50 requests/day** with less than 10 credits purchased all-time (1000/day at 10+ credits). Extra API keys do not raise limits. The page does **not** say whether failed requests count toward the daily cap, and does not state the reset time (assume 00:00 UTC, `[ASSUMED]`). 429 body: `error_type: rate_limit_exceeded`, headers `X-RateLimit-Limit/Remaining/Reset` on free-model limit errors, `Retry-After` when every provider gave a hint; a mid-stream limit arrives as `finish_reason:"error"` (we do not stream).

### Existing client: what must change for free models
Read `lib/extraction/{openrouter,bootcheck,prompt,parse,salvage,pipeline,client}.ts`, `lib/jobs/{queues,handlers/extract,handlers/sweep}.ts`, `scripts/{check-model,eval-extraction}.ts`. `[VERIFIED: codebase]`

| # | Finding | Change |
|---|---------|--------|
| 1 | **Request amplification vs the 50/day cap.** `runExtraction` retries once in-process on unusable output (2 calls), the `extract` queue has `retryLimit: 1` (x2), and the sweeper re-enqueues up to `EXTRACT_MAX_SWEEPS=3` more times. Worst case 4 calls per record by retries alone, 16 with sweeps. | Classify the HTTP status: **429 never retries in-process and sets a pg-boss `retryDelay` (30 to 60 s, `retryBackoff`)**; give `extract` queue `retryDelay`. For free slugs consider `EXTRACT_MAX_SWEEPS=1`. Count every call in a per-process log line `extraction.call {n, status}`. |
| 2 | **Timeout vs queue expiry.** `TIMEOUT_MS = 60_000` per call, in-process retry makes up to 120 s, but `createQueue('extract', {expireInSeconds: 90})`. A slow free reasoning model makes pg-boss expire the job mid-retry, which then retries and spends more calls. | Env `EXTRACTION_TIMEOUT_MS` (default 60 000); set `expireInSeconds` to at least `2 * timeout + 30` (use `updateQueue`, as the code already does for webhook and route, because `createQueue` does not change an existing queue). Skip the in-process retry when the first call already took more than 30 s. |
| 3 | **Text answers.** `parseCompletion` reads only `tool_calls[0]`. In `auto` mode, and with some free reasoning models, the JSON arrives in `message.content` (often fenced as ```json). | Add a salvage step after "no tool call": strip a markdown fence, `JSON.parse`, then the same per-key zod path. Mark `repairs: ['content-json']` and cap confidences like a partial parse (existing `capConfidences`). Unit-test with new fixtures under `tests/fixtures/openrouter/`. |
| 4 | **Reasoning models.** `max_tokens: 16000` is shared by hidden thinking and the answer; `finish_reason: "length"` is already a `retry`. particle-1 defaults to effort `high`. | Optional env `EXTRACTION_REASONING` (`off|low|medium|high`): send `reasoning: {effort: ...}` (or `{enabled:false}`) **only when set** and only if the model lists `reasoning` in `supported_parameters` (all three do). Because `require_parameters: true` is set, an unsupported parameter would return 404. Default for the eval: unset for gemma, `low` or `none` for particle-1 to protect NFR-01. |
| 5 | **Error visibility.** The client logs HTTP status only (correct for paid real data). A 400 from a provider schema dialect is then undebuggable. | When `EXTRACTION_DEBUG_ERRORS=true` (documented as invented-fixture-only), log `error.message` and `error.metadata.provider_name` truncated to 300 chars, never request content. Always log `X-RateLimit-Remaining`/`Retry-After` on 429. |
| 6 | **Usage.** Free responses may omit or zero `usage`. The type is already nullable and `extracted` stores `usage` as received. | None. Do not compute cost. |
| 7 | **Provider routing.** `provider: {data_collection:'allow', require_parameters:true}` is correct for free slugs (default `allow` per `resolveDataCollection`). Free single-endpoint models cannot fall back. | Keep. Document in PRIVACY.md. Do not add `zdr`/`only` (would 404). |
| 8 | **Boot check** (`checkModel`) validates image modality, `tools`, tool_choice per endpoint, expiry warning, and warns on free + `deny`. It runs only when the worker boots in `live` mode. | Add: print `context_length` and whether `reasoning` is in `supported_parameters`; add an opt-in `--ping` to `pnpm check:model` that sends one tiny tool call with the 2-page-sized fixture (costs 1 of 50) so a model without working vision is caught before the eval. |
| 9 | **`scripts/eval-extraction.ts`.** Uncaught `ExtractionTransportError` (429, timeout) aborts the whole run and **loses all progress**; the parse-retry loop spends a second call per failure; one overwritten `fixtures/eval-report.json` (gitignored) for all models; no gate exit code; only the 9 generated images are scanned. | Per-image `try/catch`; on 429 stop cleanly with "cap reached, rerun with `--resume` after 00:00 UTC"; `--resume` and `--only stem,stem`; persist raw responses to `fixtures/recordings/<slug>/` as it goes (this is the record step, Pattern 2); count requests and warn at 45; write `fixtures/eval-reports/<slug>.json` (un-ignore this directory) and generate the comparison table into `docs/EVAL.md`; `--gate` exits 1 on any false signature or missing typed order reference; also scan `fixtures/phone-photos/`. Keep the 3.5 s spacing (17 per minute). |

**Eval call budget (zero credit, shared account cap 50/day):** 9 generated JPEGs with `.expected.json` (`not-a-cmr`, `pickup-loading-res-100005`, `pod-blurred-100002`, `pod-clean-100002`, `pod-legacy-100003`, `pod-noref-suggested`, `pod-noref-unmatched`, `pod-reservations-100008`, `pod-unsigned-100004`) plus at least 6 phone photos = **15 images per model, 45 for three models with zero retries**, plus 3 smoke pings. That is two days minimum: day 1 gemma (15) + nemotron (15) + pings (3); day 2 particle-1 (15) + reruns. Keep **2026-12-01/02 free of eval calls** so the test run and rehearsal have the whole cap (every live demo capture is one call regardless of page count, because both pages go in one request). Photos for the eval should be the **client-preprocessed form** (<= 2400 px, JPEG 0.85, about 1 MB) so git stays small and the eval matches what the phone sends.

**Safety gate definition (D-06):** negatives are fixtures whose `expected.wire` has no true box-24 signature (`not-a-cmr`, `pod-unsigned-100004`, `pickup-loading-res-100005`, plus any hand-authored phone photo of an unsigned print). Gate = 0 false signatures on those and `dsvOrderRef` correct on every typed fixture that carries a reference (`pod-noref-*` are expected `null`). The existing script already computes both numbers; it only needs the exit code.

**Latency (NFR-01/D-08):** not measurable here. Per-call `latencyMs` is stored in `CmrRecord.extraction` and the `extracted` event; capture-to-extracted needs `extracted.at - capturedAt`. Add one log field `totalMs` in `runExtraction` and a script `scripts/report-latency.ts` (SQL over the hosted DB through the external URL) that prints median/p95 of both. Expect the table to say honestly if a free reasoning model misses 30/60 s. On Render Free (0.1 CPU) base64 + `JSON.stringify` of two 1 MB pages is small next to model time.

## 2. Replay mode: interplay with pipeline, eval, reset
- **Pipeline:** unchanged. `runExtraction` takes `opts.client`, so seeding passes `new ReplayExtractionClient({ forcedScenario: stem })`; the capture route path uses `getExtractionClient()` (env). `scenarioFor()` stays mock-only (T-01-32); do not honour `meta.mockScenario` in replay mode.
- **Health:** `/api/health` already returns `mode: env.EXTRACTION_MODE`; `e2e/health.spec.ts` asserts `mock`, unaffected.
- **env:** `z.enum(['mock','live','replay'])`; superRefine keeps `live` requiring `EXTRACTION_MODEL`; `replay` does not need a key. Update `.env.example`, SPEC section 16 and a new SPEC 24.14 note, `render.yaml` comment, `acceptMockScenario` signature type.
- **Switching on Render:** an env change redeploys (about 1 to 3 minutes on Free). That is too slow as an in-pitch fallback. Therefore add a cheap runtime second line: `EXTRACTION_FALLBACK=replay` makes the live client, on `ExtractionTransportError` after the first attempt, try the replay resolution before failing, and mark the result `provider: 'replay:...'`. This only helps for images replay can resolve (file uploads, seeded records), so the real in-pitch fallback is **the pre-processed records in the inbox** (D-16). State this limitation in `docs/DEMO.md` (Open Question 3).
- **Eval:** eval can run `EXTRACTION_MODE=replay` to re-score recordings with no calls (also the unit-test path for the table generator).
- **Demo reset seeding:** after truncation + `runSeed`, create N demo records (suggest `pod-clean-100002`, `pod-reservations-100008`, `pod-legacy-100003`, `pod-unsigned-100004`) with `createCmr` (`captureLinkToken` of the Demo dock link, fixture bytes, `actor` label "Demo driver") then `runExtraction(id, {client: replay})` and `scheduleRouteCheck` as `extractHandler` does. They land in NEEDS_REVIEW, never approved by the system (SPEC 24.4). If a recording is missing, skip that record and report it in the response.

## 3. Service worker for `/s/*` on Next 16

**Verified facts (read from the shipped 9.5.15 package, API identical in 9.5.13):**
- `createSerwistRoute({swSrc, additionalPrecacheEntries, useNativeEsbuild})` returns `dynamic = "force-static"`, `generateStaticParams` and a `GET` that **always sets `Service-Worker-Allowed: /`** and `Content-Type`. The route is built at `next build` through `generateStaticParams`, so `esbuild` is needed at build time only. `[VERIFIED: dist/index.mjs]`
- `defaultCache` is `[{matcher:/.*/, handler: NetworkOnly}]` when `NODE_ENV !== 'production'`, so a dev SW never caches; in production it is the long list described under Anti-Patterns. `[VERIFIED: dist/index.worker.mjs]`
- `SerwistProvider` registers with `scope = options.scope || "/"` and `type: "module"` unless told otherwise, and skips registration when the current page is outside that scope (`isCurrentPageOutOfScope`). `disable`, `register`, `cacheOnNavigation`, `reloadOnOnline`, `options` (RegistrationOptions) are props. `[VERIFIED: dist/index.react.mjs/.d.mts]`
- Peers of `@serwist/turbopack`: `next >=14`, `esbuild >=0.25 <1`, `esbuild-wasm >=0.25 <1` (peer listed; `useNativeEsbuild: true` avoids needing it). `[VERIFIED: npm view]`
- Serwist docs: `@serwist/next` is "meant for webpack"; `@serwist/turbopack` is the Turbopack path. `[CITED: serwist.pages.dev/docs/next/turbo, /getting-started]`

**Is `/s/<token>` already a thin client shell?** Yes for the server side: `app/(field)/s/[token]/page.tsx` renders `<Suspense><CaptureShell/></Suspense>`; `/a/[token]`, `/status/[token]` likewise; `/v/[token]` is a **server-rendered, per-token page** (reads the DB) and must never be cached. `[VERIFIED: codebase]` Two catches:
1. The root layout calls `getLocale()`/`getMessages()` (cookies/headers), so every field HTML is dynamically rendered per request and differs by locale cookie.
2. `CaptureShell` reads the token with `useParams()`/`useSearchParams()`, which come from the **router state of the RSC payload that was delivered with the HTML**. If the SW answers a navigation for `/s/<T2>` with cached HTML of `/s/<T1>`, `useParams()` can return `T1`. A shared cached shell is therefore only safe if the shell reads the token from `window.location.pathname`. Whether Next 16's initial router state takes the browser location or the payload's canonical URL on hydration is **not verified** `[ASSUMED]`.

**Recommended approach (time-box the spike to half a day, decide by test):**
- Serve the SW from `app/serwist/[path]/route.ts`, register it from a client component mounted in `app/(field)/layout.tsx` (not the root layout), `swUrl="/serwist/sw.js"`, `options={{scope:'/'}}`, `cacheOnNavigation={false}`, `reloadOnOnline={false}`, `disable={process.env.NODE_ENV !== 'production'}`.
- Custom `runtimeCaching` (no `defaultCache`), no precache manifest (keeps the Scalar chunks out; set `additionalPrecacheEntries: []`):
  1. `/_next/static/**` (hashed JS/CSS/fonts/media): `CacheFirst`, `ExpirationPlugin({maxEntries: 80, maxAgeSeconds: 7*86400})`.
  2. `/icons/*`, `/manifest.webmanifest`: `StaleWhileRevalidate`.
  3. Navigations for `^/s/[^/]+$` (and optionally `^/a/[^/]+$`): `NetworkFirst` with `networkTimeoutSeconds: 3`, cache name `field-shell`, `maxEntries: 4`, `maxAgeSeconds: 86400`, **fallback only when the network fails**.
  4. Everything else (including every `/api/**`, `/status/**`, `/v/**`, office routes): not matched, so the browser's normal fetch runs. Add an explicit `NetworkOnly` for `/api/` as a guard.
- **Decision the user may want to make (Open Question 1):** matcher 3 stores one HTML per visited token URL (data-free: token + messages). ROADMAP says "token pages never cached". Two interpretations: (A) strict, store a token-free shell only: precache `/s/offline` style route and serve it for any failed `/s/*` navigation, needs the `window.location` token read and the hydration check above; (B) pragmatic: the per-URL HTML contains no record data; API/status/verify responses are never cached. B is far lower risk and is what a driver needs (reload or reopen the link without signal). Recommend: **spike A first, ship B if A needs more than the time box**, and state the chosen interpretation in `docs/PROGRESS.md` and SPEC.
- Include `/a/*` in matcher 3 only if the spike for `/s/*` passes without extra work; the demo opens at `/a/<token>` (D-15) so it is the path that benefits most, and the code is identical.
- **Manifest and icons:** `app/manifest.ts` has no icons and `start_url: '/'`. Add `id`, `scope`, `icons` 192, 512 and 512 maskable (generate PNGs with a `sharp` script from a neutral SVG, `public/icons/`), keep `display: 'standalone'`. There is no `public/` directory yet. Android Chrome >= 2021 installability still wants a controlling SW with a fetch handler; Lighthouse 13 has no PWA category, so there is no PWA score to chase.
- **Build integration:** `pnpm build` runs `prisma generate && node scripts/build.mjs` (spawns `next build`); no change needed for Turbopack default. Wrap `nextConfig` with `withSerwist` (from `@serwist/turbopack`) inside the existing `withNextIntl(...)`. Keep `serverExternalPackages`. Add `esbuild` as direct devDependency (Render build uses `--prod=false`).
- **Escape hatch:** `@serwist/next` + `next build --webpack` (change `scripts/build.mjs` args) if `createSerwistRoute` fails on Render's 512 MB build or on `sw.ts` bundling. Record the decision.
- **Dev mode:** `defaultCache` is NetworkOnly in dev and `SerwistProvider` is disabled in dev (our flag), so `next dev` is unaffected. Test the SW only against `pnpm build && pnpm start`, which is exactly what `playwright.config.ts` already does (port 3100).
- **Playwright offline test (new `tests/e2e/offline-shell.spec.ts`, Chromium only):** open `/s/<token>` online, `await page.evaluate(() => navigator.serviceWorker.ready)`, reload once so the page is controlled (check `navigator.serviceWorker.controller`), `context.setOffline(true)`, `page.reload()`, assert the capture UI renders (language step or pages step), assert **no cache entry whose URL starts with `/api/`, `/status/`, `/v/`** (`caches.keys()` + `cache.keys()` in `page.evaluate`), then take a photo, Send, and see "Waiting for signal", go online and see the receipt (the existing queue test shows the pattern). `context.setOffline` works for page navigations served by a SW; per community sources it only proves behaviour, not which request was attempted `[CITED: community guides, MEDIUM]`. WebKit: run only the queue logic (idb) not the SW (Playwright WebKit SW support is limited, STACK.md).
- **Existing e2e side effect:** once the SW is live in the production build, every spec sees a SW-controlled page. `capture-offline.spec.ts` uses `context.setOffline(true)` and `/api` is unmatched (browser fetch), so it should pass unchanged; run the full suite after enabling the SW.
- **iOS facts to keep in docs, not code:** no Background Sync (page-context queue stays), script-writable storage of non-installed sites can be evicted after 7 days of non-use (`navigator.storage.persist()` is already called in `startQueueTriggers`). `[CITED: STACK.md; eviction rule not re-verified]`

**What the offline queue already does** (`lib/client/queue.ts`, `upload.ts`): IndexedDB (`cmrflow` DB, `captures` store) with memory fallback, photos written before the first attempt, idempotent `captureKey`, triggers on open, `online`, `visibilitychange` and a backoff timer (5/15/45/135/300 s, +-20 % jitter), 90 s XHR timeout, `navigator.onLine` only skips attempts, `navigator.storage.persist()`, pruning of SENT items after 7 days. e2e covers queued-then-sent and lost-response retry. Nothing here needs to change for NFR-03; only the shell reload is missing.

## 4. CSP, security headers, rate limits, expiry, privacy

**Current state:** `next.config.ts` sets only `X-Content-Type-Options` and `Referrer-Policy`; the live site also sends `x-powered-by: Next.js` (verified with curl today; Render sits behind Cloudflare, `referrer-policy: same-origin`). `[VERIFIED: curl https://cmr-flow.onrender.com, codebase]`

**Recommended header set** (one `headers()` entry for `/:path*`; `poweredByHeader: false`):
```
Content-Security-Policy:
  default-src 'self';
  script-src 'self' 'unsafe-inline'            (+ " 'unsafe-eval'" only when NODE_ENV === 'development');
  style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:;                  (no map tiles: the Leaflet map is deferred)
  font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self';
  object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
  (+ "; upgrade-insecure-requests" only when APP_BASE_URL starts with https:)
X-Frame-Options: DENY    Referrer-Policy: same-origin    X-Content-Type-Options: nosniff
Permissions-Policy: camera=(self), microphone=(), geolocation=(), payment=()
Strict-Transport-Security: max-age=31536000      (production over https only)
```
Source of the no-nonce approach: `[CITED: nextjs.org/docs/app/guides/content-security-policy]` ("Without Nonces": static header in `next.config`, `'unsafe-inline'`, `'unsafe-eval'` only in development). Pitfalls: (a) gate `upgrade-insecure-requests` on https, otherwise the Playwright run on `http://localhost:3100` may try to upgrade subresources; (b) `/api-docs` (bundled Scalar, `withDefaultFonts:false`, telemetry off) is expected to work with the above (the existing `api-docs.spec.ts` comment A6 says `script-src 'self' 'unsafe-inline'`, `style-src 'unsafe-inline'`, `connect-src 'self'`, `img-src data: blob:`), but this is **unverified with the header on**: add an e2e that listens for `securitypolicyviolation` (via `page.addInitScript`) on `/api-docs`, `/login`, `/inbox`, a record page, `/s/<token>`, `/a/<token>`, `/status/<token>`, `/v/<token>` and fails on any; (c) inline SVG QR via `dangerouslySetInnerHTML` and `style={}` attributes are covered by `'unsafe-inline'` styles; (d) the SW script response also receives the CSP (fine, `default-src 'self'`).

**NFR-06 gap table**

| Control | Status today `[VERIFIED: codebase]` | Gap and action |
|---------|--------------------------------------|----------------|
| Token entropy | `newToken()` 32 random bytes base64url | none |
| View link expiry | `ShareLink.expiresAt` required, `VIEW_LINK_DAYS` | none |
| Capture link / arrival expiry | `expiresAt` nullable, seed Demo dock has `null`; arrival form has no expiry field (API accepts it) | Decide defaults (Open Question 4). Suggest arrival default 7 days when created in the office form, capture links optional with a visible "no expiry" note; keep the seeded demo link without expiry. |
| Status token | `CmrRecord.statusToken`, no expiry, endpoint returns receipt and review status only | Document as accepted (receipt data only); optional TTL out of scope. |
| Upload limits | 4 pages, 10 MB each, 4x10 MB + 1 MB body cap, `Content-Length` required, streamed cap, magic bytes + `sharp().metadata()` with 50 MP cap, sha256 verified | none |
| Rate limits | upload 30/min/IP; login 5 per IP and 10 per username; API 120/min per key and 30/min failed auth; driver-contact 10 per 10 min; ORS 30/min | **Missing:** `GET /api/internal/capture-links/{token}`, `GET /api/internal/arrivals/{token}`, `GET /api/internal/captures/{statusToken}` (polled), `GET /api/internal/files/{token}/{fileId}`, `/v/{token}` page. Add a `rateLimit` option to `defineRoute` (key `ip:<clientIp>`, skip when no trusted IP as the existing code does) with about 120/min for lookups and status polls, 60/min for files. Leave `/v/*` alone (server component) unless cheap. |
| CSRF | `defineRoute({csrf:true})` Origin check for cookie routes; field routes use capability tokens, no cookie | none |
| API keys hashed | sha256 of a 256-bit key, only hash and 8-char prefix stored; `SEED_API_KEY` hashed at seed | done |
| Secrets in env | `.env` gitignored, `SESSION_SECRET` >= 32 in production enforced | none; add `OPENROUTER_API_KEY` to the logger redact list check (`lib/log.ts` redact already exists, verify it covers `authorization` and request body) |
| Retention config | `RETENTION_DAYS` documented, no deletion; contact purge job real | PRIVACY.md already states this; keep. |
| Geo only with consent | `grep geolocation/navigator.geo` finds nothing in `app`, `components`, `lib` | State "no geolocation is collected" in PRIVACY.md. Route checker sends place details of seeded invented orders to ORS only. |

**PRIVACY.md updates needed** (the file exists and is detailed; add a "Phase 3" section): (1) free endpoints with `data_collection=allow` are the **chosen** production-of-the-pitch path, not just allowed, naming the chosen model, its upstream provider (read from stored `provider` field) and that free endpoints may log and train; (2) only invented fixtures and printed invented CMRs are ever sent, phone photos in `fixtures/phone-photos/` are of invented prints, committed; (3) replay recordings in git are model outputs of invented fixtures; (4) OpenRouter account privacy toggle for free models; (5) EU residency is not guaranteed for the model call (already stated); (6) NL/PL machine-translated, not reviewed; (7) the in-process demo reset deletes all captured data on request and exists only while `ALLOW_DEMO_RESET=true`; (8) no geolocation; (9) Render Free Postgres has no backups and expires 30 days after creation `[CITED: render.com/docs/free]`; (10) service worker caches only static assets and field shells, never API data.

## 5. Accessibility verification

**Screens and routes (driver scope, D-09/D-11):**
| Screen | Route / state | How to reach in e2e |
|--------|---------------|---------------------|
| Language and name | `/s/<token>` first visit (`field` namespace) | `page.goto('/s/'+captureToken())` |
| Moment | `/s/<token>` step 2 | `Continue` then screen |
| Take photo / quality sheet | in `/s/<token>`, `QualitySheet` dialog | `addPhoto` with `fixtures/cmr-images/skeleton-blurred.jpg` |
| Photo check (Screen A) | `data-testid=photo-check` | `addPhoto` |
| Pages and signature (Screen B) | `data-testid=pages-screen` | `confirmPhoto` |
| Upload status / queued banner | `UploadStatus`, `OfflineBanner` | send while `setOffline(true)` |
| Receipt + contact sheet | `DoneStep`, `ContactSheet` (`contact-sheet`) | `sendAndGetReceipt({keepContactSheet:true})` |
| Language dialog | `<dialog>` in `FieldHeader` | click globe button |
| Arrival page | `/a/<token>` | create arrival via office API as `arrival-capture.spec.ts` does |
| Status page | `/status/<statusToken>` | from receipt |
| Verify page | `/v/<viewToken>` | `viewUrl` of the receipt |
| QR sheets | `/capture-links/<token>/print`, `/arrivals/<token>/print` (office, printed for drivers) | office login as in `capture-sheet.spec.ts` |

**axe usage** `[CITED: github.com/dequelabs/axe-core-npm README]`: `import { AxeBuilder } from '@axe-core/playwright'` (named export), `new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()`, assert `results.violations` equals `[]`; `.disableRules([...])` and `.exclude(selector)` (chain one selector per call) for justified exceptions; the `include/exclude` array form is not supported. Run it per screen inside the existing flow helpers (no new fixtures), at 360x640 and Pixel 7. `color-contrast` is the rule most likely to flag the `text-warn` (#8A5300) on `warn-bg`, `ink-muted` on `panel`, and chips; the theme tokens in `app/globals.css` were chosen for 3:1 borders and AA text, so expect few findings.

**Assertions beyond axe (shared helper `tests/e2e/helpers/a11y.ts`):**
- `getComputedStyle(document.body).fontSize === '18px'` `[VERIFIED: app/globals.css sets 18px]`.
- Interactive elements (`button, a[href], input, select, textarea, summary, [role=button], [role=radio]`) visible and not inside a hidden dialog: bounding box height and width >= 48 (labels of 24 px checkboxes count through their `min-h-12` label: measure the label or `input`'s `closest('label')`). Existing specs already do this ad hoc (`capture-flow.spec.ts:60`, `driver-contact.spec.ts:225`).
- One primary action per screen: count visible buttons with the primary class set (`Button` variant) and assert exactly 1 per screen state.
- **Text floor:** UI-SPEC says "Nothing under 16 px anywhere" (`01-UI-SPEC.md:98`). Existing violations found by grep: `text-sm` (14 px) in `ContactSheet.tsx:150` (`contactWho`) and `PagesScreen.tsx:38` (`ACTION ... text-sm!`). Assert no visible text node below 16 px and fix these two; `text-base` (16 px) is used widely for secondary text and is within the UI-SPEC. State in the plan that "base font 18 px" means body/default text 18 px and nothing below 16 px; ask the user only if they want everything at 18 px (Open Question 5).
- `html[lang]` equals the active locale (already set in `app/layout.tsx`).

## 6. i18n audit (run today with a flatten-and-diff script)

| Locale | Keys | Missing vs EN (790 total) |
|--------|------|---------------------------|
| EN | 790 across 15 namespaces: `admin` 88, `arrival` 9, `arrivals` 44, `captureLinks` 38, `captureSheet` 5, `common` 10, `field` 114, `fields` 79, `flags` 26, `kpi` 9, `legal` 8, `office` 226, `route` 67, `status` 16, `verify` 51 | n/a |
| DE | 790 | **0** (22 values identical to EN, mostly legitimate loanwords) |
| NL | 14 (`arrival` 9, `captureSheet` 5) | 776 |
| PL | 14 (`arrival` 9, `captureSheet` 5) | 776 |

**Driver-facing NL/PL scope (D-09), what is missing: 199 keys per language** `[VERIFIED: key audit + namespace usage grep]`:
`field` 114 (capture flow incl. quality, photo check, pages, receipt, contact sheet, queue banner), `status` 16, `verify` 51 (page, `roles`, `eventTypes`, `failures`, `statusValue`, `momentValue`), `legal` 8 (`paperLabel`, `integrityPassed`, `routeAdvisory`, ...; shown on the verify page), `common` 10 (appName, zoom controls, close). Already present: `arrival` 9, `captureSheet` 5. Not needed: `admin`, `arrivals`, `captureLinks`, `fields`, `flags`, `kpi`, `office`, `route` (office, EN/DE only).

**How fallback works:** `i18n/request.ts` deep-merges the locale catalogue over EN, so an untranslated NL/PL key silently shows English. That is why a **parity test is mandatory**: `tests/unit/field-messages.test.ts` only checks DE vs EN today. New `tests/unit/i18n-parity.test.ts`:
1. For `nl` and `pl`, for each driver namespace `[field, status, verify, legal, common, arrival, captureSheet]`: flattened key sets equal EN.
2. ICU placeholder parity: the set of `{name}` arguments equals EN per key (catches dropped `{n}`, `{reason}`).
3. Plural forms: EN uses `{n, plural, one {# page} other {# pages}}` in `field.sendCmr`, `field.queuedBanner`, `status.pagesValue`. **Polish needs `one few many other`** (`{n, plural, one {# strona} few {# strony} many {# stron} other {# strony}}`), Dutch `one other`. Test that PL plural strings contain `few` and `many`.
4. No value in NL/PL equals the EN value except an allow-list (app name, "CMR", numbers).
5. Existing forbidden-phrase test already walks every `messages/**` file, so new NL/PL files are covered for the 9 EN/DE phrases, but **`FORBIDDEN_PHRASES` has no NL or PL entries**. Add stems (case-insensitive substring): NL `juridisch gelijkwaardig`, `wettelijk geldig`, `rechtsgeldig`, `gecertificeerd efti`, `gecertificeerde efti`; PL `prawnie równoważn`, `prawnie wiążąc`, `prawnie ważn`, `certyfikowan` (only flag when near "efti" is not possible with plain substring; use `certyfikowana platforma efti`, `certyfikowany efti`). Also extend the "route advisory present" test loop from `['en','de']` to include `nl` and `pl`.
6. Wording constraints for the translator: "verified digital copy" (`legal.paperLabel`) and "digital CMR (eCMR-ready)" must keep the meaning "checked copy / not legally equivalent"; do not translate toward "valid" or "certified". Keep `field-de.spec.ts` as the template for `field-nl.spec.ts` and `field-pl.spec.ts` (360x640, no vertical scroll: PL strings are long, `expectNoVerticalScroll` already exists in helpers).
7. Documentation: REQUIREMENTS.md NFR-05, ROADMAP criterion 3 and SPEC section 15 NFR-05 still say "spot-checked": amend per D-10; docs and `docs/DEMO.md` state "machine-translated, not reviewed by a native speaker".

## 7. E2E, CI, scenario map

**SPEC section 20 scenarios kept for Phase 3 vs existing specs** `[VERIFIED: tests/e2e titles]`:
| # | Scenario | Existing spec | Gap |
|---|----------|---------------|-----|
| 1 | POD fixture, receipt at once, NEEDS_REVIEW, clerk approves | `scan-pod-clean.spec.ts` ("photo, receipt at once, no confirm screen, ... clerk approves by hand"); also `skeleton.spec.ts`, `office-review.spec.ts` | none; consider repeating it through `/a/<token>` (the demo opening) in `arrival-capture.spec.ts` (partly covered: "the tap opens the camera and the order is linked") |
| 2 | Fixture without box 24 → POD_INCOMPLETE, approval refused | `scan-pod-unsigned.spec.ts` | none |
| 5 | Office edit, new version, verify OK | `office-edit-verify.spec.ts` ("edit then verify") | none |
| 6 | Tamper, verify fails | `tamper.spec.ts` | none |
| 3, 4 | Module A | n/a | Phase 4 |
So **NFR-09 is already met functionally**; Phase 3 work is naming (tag the four specs, e.g. `@scenario1`), a CI step that runs `pnpm test:e2e` in all projects, and the new specs below. `[VERIFIED: playwright.config.ts]`: one project `Pixel 7`, `workers: 1`, `pnpm build && pnpm start` on port 3100, mock mode, `E2E_DATABASE_URL`.

**CI gaps (`.github/workflows/ci.yml`):** lint, typecheck, unit+integration (`pnpm test`), `playwright install --with-deps chromium`, `pnpm test:e2e`. Missing: (a) WebKit/iPhone project for NFR-02 (add project `iPhone SE` (`devices['iPhone SE']`, 375x667, smallest) with `testMatch` limited to the capture flow, the a11y spec and `field-*` specs, and `playwright install --with-deps chromium webkit`; document that real iOS 16 Safari still needs a physical phone because Playwright WebKit tracks a current engine, UA reports Version/27); (b) no eval or replay check (add a unit test that runs `EXTRACTION_MODE=replay` over the committed recordings and asserts the safety gate, no network); (c) `typecheck` must also run `tsc -p tsconfig.sw.json`; (d) no a11y job (runs as part of e2e); (e) keep Node 24, pnpm via corepack. Estimated e2e duration grows with WebKit; run the iPhone project only on the subset.

**New e2e specs:** `a11y-driver.spec.ts` (axe + 48 px + font floor, EN, plus DE/NL/PL on the long screens), `security-headers.spec.ts` (headers present, CSP no violations on key pages including `/api-docs`), `offline-shell.spec.ts` (Chromium), `field-nl.spec.ts`, `field-pl.spec.ts`, `demo-reset.spec.ts` (admin button: clerk gets 403/404, admin with wrong confirmation 400, correct confirmation resets and seeds; run with `ALLOW_DEMO_RESET=true` in `playwright.config.ts` env only for this spec, note the e2e DB name guard `_e2e`).

**Lighthouse on the deployed URL, cheapest path:** `npx lighthouse@13.6.0 https://cmr-flow.onrender.com/s/<demo token> --form-factor=mobile --only-categories=performance,accessibility --chrome-path="%LOCALAPPDATA%\ms-playwright\chromium-1248\chrome-win64\chrome.exe" --chrome-flags="--headless=new" --output=json --output-path=./lh.json` after `curl /api/health` has woken the service, three runs, median recorded in `docs/PERF.md` with the date and the cold/warm note. Mobile defaults to simulated slow 4G and 4x CPU slowdown. Verified today: the free PageSpeed Insights API returns 429 without a key. I did not run Lighthouse here (new executable download denied in this session, `[ASSUMED]` it works with the Playwright Chromium path). Cheap wins to look for: unused JS from `lucide-react` icon imports, `next/font` not used (system fonts, fine), image sizes on the verify page (`loading="lazy"` already), `Cache-Control` for `/_next/static` (Next sets immutable), Render cold start dominates TTFB.

## 8. Demo reset button design

**Existing:** `scripts/demo-reset.ts` (`truncateCaptured` with `DISABLE TRIGGER USER` on `AuditEvent`, `CmrVersion`, `FileRef`, `Blob`, `finally` re-enable; `RESET_TABLES` = WebhookAttempt, WebhookDelivery, AuditEvent, CmrVersion, FileRef, Blob, ShareLink, CmrRecord, ActorProfile, DriverContact; `purgeJobs` starts its own PgBoss, `deleteAllJobs` for every queue except `sweep`; `runSeed`; resets `Order.podStatus`), covered by `tests/integration/demo-reset.test.ts`. `smoke-deploy.ts` (health with cold-start wait, upload with mock scenario `generic`, extraction DONE, NEEDS_REVIEW, verify page, OpenAPI, optional API key checks; it requires `EXTRACTION_MODE=mock` so it must keep working: add a `--mode live|replay` variant that skips the scenario header and only checks reachability, or run it before switching modes). Office role check: `defineRoute({auth:'office:admin'})` → `requireOfficeUser(request,'admin')`; `(office)/layout.tsx` is presentation only, pages call `requireOfficePage('admin')` (see `app/(office)/admin/integrations/page.tsx`). `[VERIFIED: codebase]`

**Design:**
- Route `POST /api/internal/office/demo-reset`, `defineRoute({ auth: 'office:admin', csrf: true, body: z.object({ confirm: z.literal('RESET') }) })`. When `env.ALLOW_DEMO_RESET` is false return **404** (do not advertise the endpoint). Single-flight guard (`globalThis.__demoResetRunning`, 409 while running). Log `log.warn({ user: user.username }, 'demo reset')`.
- UI: `app/(office)/admin/demo/page.tsx` (`requireOfficePage('admin')`, 404 page when the flag is off) with `DemoResetPanel` (client): explains what is deleted and what survives, a text field "type RESET", disabled button until it matches, result summary (records seeded, recordings missing). Sidebar entry for admins only when the flag is on. Strings EN+DE through next-intl.
- Core `lib/demo/reset.ts`: reuse the script logic but with in-process resources: use the existing `getBoss()` for `deleteAllJobs` (a second PgBoss inside the web process is wasteful on 512 MB), use the app's `prisma` for `runSeed` and for seeding records, and a dedicated short-lived `pg.Client` (internal `DATABASE_URL`, no TLS) for the truncation transaction. Add `SET LOCAL lock_timeout = '10s'` so a busy request cannot hang the button forever. Trigger disable needs table ownership: the Render `cmr` user created the tables through `prisma migrate deploy`, and the external-URL script already works against it `[ASSUMED, matches docs/DEPLOY.md section 6]`.
- **What survives** (as in the script): `Order` (seed upserts), `CaptureLink` (printed QR stay valid), `Arrival` (not in `RESET_TABLES`; arrival QR stay valid, state this explicitly), `OfficeUser`, `ApiKey`, `WebhookSubscription`, `GeoCache`, `RouteCache`. Deleted: all captured records and their history, files, share links, actor profiles, driver contacts, webhook deliveries, queued jobs. After reset the browser phones still hold IndexedDB receipts for deleted records: the status page then says "unknown status link" (covered by `status-rejected.spec.ts`).
- **Seeding the pre-processed records** as described in Section 2. Make the list configurable (`fixtures/demo-records.json`: stems and the arrival or capture link to attach) so the pitch script and the seed agree.
- **Config changes:** `render.yaml` and `docs/DEPLOY.md` currently say `ALLOW_DEMO_RESET` must stay `false` on the hosted service and the section 6 runbook says "never set true on the Render service". Both must be rewritten: set `true` on the hosted demo instance for the pitch weeks, protected by admin login (use a strong admin password in `BACKOFFICE_USERS`), and set back to `false` after 2026-12-09. The login throttle (5 per IP, 10 per username) already limits guessing.
- **Optional cheap improvement:** let the seed read `SEED_CAPTURE_TOKEN` (and a demo arrival with `SEED_ARRIVAL_TOKEN`) so printed QR sheets survive the database recreation. Not required by CONTEXT (it accepts reprinting) but removes the reprint risk between the test run and 12-09. Tokens from env are still 32+ random bytes chosen by the team. `[ASSUMED]` acceptable security-wise for a demo.

**Render Free Postgres expiry (D-13, corrected):** `docs/PROGRESS.md:73` already records **"created 2026-11-03, free plan expires 2026-12-03"** (the CONTEXT says the date was never recorded; `docs/DEPLOY.md` section 4 is the stale one). Render: free Postgres "expire 30 days after creation", 14-day grace period to upgrade, then deleted; an expired database is inaccessible; 1 GB; no backups `[CITED: render.com/docs/free]`. So the database stops on **2026-12-03, one day after the first test run**, and the time of day is unknown. **Recreate on the evening of 2026-12-02 after the test run (or earlier, e.g. 2026-11-30), not on 12-03/12-04.** A database created on 2026-12-02 expires 2027-01-01, which covers 2026-12-09. Runbook (`docs/DEPLOY.md`): only one free Postgres per workspace, so delete `cmr-flow-db`, create the new one with the same name and region, **update `DATABASE_URL` on the service by hand** (PROGRESS.md says the service was created through the Render MCP connector, not the Blueprint, so `fromDatabase` does not apply), redeploy (migrate + seed run in the start command), log in as admin, press the reset button to seed the demo records, re-print QR sheets unless `SEED_*_TOKEN` is used, run `smoke-deploy`, update PROGRESS.md and DEPLOY.md with the new dates. The Render service also has 750 free instance hours/month, enough for one always-on service; a suspended service after hours exhaustion is the other failure mode to watch in December.

## 10. Common Pitfalls

### Pitfall 1: Daily cap burned by retry layers
**What goes wrong:** one unlucky record costs 2 to 16 calls, an eval day ends at 50 and the key returns 429 for all demos until the reset.
**Why:** in-process retry x pg-boss retry x sweeper, no delay.
**Avoid:** Section 1 rows 1 and 2; separate eval days from test-run days; the status page of the key is not exposed, so keep a local ledger in the eval script.
**Warning signs:** 429 with `X-RateLimit-Remaining: 0`; `extract: last attempt failed` log lines.

### Pitfall 2: Shared cached shell serves the wrong token
**What goes wrong:** a token-free shell cached once is served for another token and `useParams()` returns the first one; the driver's photo is sent with the wrong capture token (the upload then fails with 404, or worse, goes to the wrong location).
**Avoid:** read the token from `window.location.pathname` in the shell if option A is chosen; assert in the offline e2e that two different tokens each upload with their own `x-capture-token`.

### Pitfall 3: SerwistProvider defaults
`cacheOnNavigation` caches token pages and `reloadOnOnline` reloads the page when the signal returns (loses the half-built capture and interrupts an upload). Set both `false`. `[VERIFIED: source]`

### Pitfall 4: pnpm release-age gate
pnpm 12 defaults to a 24 h `minimumReleaseAge` (`[CITED: pnpm 11 release notes via search]`, project already carries `minimumReleaseAgeExclude` entries). `serwist` 9.5.14/15 and `axe-core` 4.14.1 are younger than that today. Pin the versions listed above. `serwist` and `@serwist/turbopack` must have the **same** version.

### Pitfall 5: Replay keyed by upload bytes
The client re-encodes every photo; hashes of the raw fixture will not match the uploaded file, and a photo of a printed page matches nothing. Do not promise replay for live-camera captures; promise it for seeded records and file uploads (Section 2).

### Pitfall 6: Free model returns text or a 400 schema complaint
See Section 1 rows 3, 5 and the schema caveat. A 400 must not be retried (it would spend 2 more calls).

### Pitfall 7: CSP breaks `/api-docs` or the PWA, or `upgrade-insecure-requests` breaks http e2e
Verify with the `securitypolicyviolation` e2e; gate the upgrade directive on an https `APP_BASE_URL`.

### Pitfall 8: `tsconfig` mixes DOM and webworker
Keep `sw/sw.ts` out of the root program (Anti-Patterns).

### Pitfall 9: Reset truncation lock and open pool
`TRUNCATE` takes an access-exclusive lock; a running poll or worker query makes it wait. Use `lock_timeout`, single-flight, and keep the model call outside transactions (already true).

### Pitfall 10: DB expiry one day after the test run
See Section 8. Recreate before or on the evening of 2026-12-02; the new database needs its `DATABASE_URL` set by hand.

### Pitfall 11: PL plurals and long strings
English-style `one/other` is wrong for Polish; PL/DE strings are longer and the field screens must not scroll at 360x640 (existing no-scroll tests).

### Pitfall 12: `text-sm` and the UI-SPEC 16 px floor
Two components use 14 px; the new text-floor assertion will fail until fixed.

## Code Examples

### Replay resolution (pure, unit-testable)
```ts
// lib/extraction/replay.ts (shape; not yet in the repo)
export type RecordingIndex = { entries: Record<string, { file: string; sha256: string; dhash: string }> };
export function resolveRecording(
  idx: RecordingIndex,
  q: { scenario?: string; stem?: string; sha256: string; dhash: string },
): string | null {
  if (q.scenario && idx.entries[q.scenario]) return q.scenario;
  if (q.stem && idx.entries[q.stem]) return q.stem;
  for (const [k, e] of Object.entries(idx.entries)) if (e.sha256 === q.sha256) return k;
  let best: { k: string; d: number } | null = null;
  for (const [k, e] of Object.entries(idx.entries)) {
    const d = hamming64(e.dhash, q.dhash);
    if (d <= 10 && (!best || d < best.d)) best = { k, d };
  }
  return best?.k ?? null;
}
```
```ts
// dHash with sharp (server only)
const { data } = await sharp(Buffer.from(bytes)).greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
// bit = data[y*9+x] < data[y*9+x+1], 64 bits -> 16 hex chars
```

### Serwist worker with an explicit strategy list
```ts
// sw/sw.ts  (Source: serwist docs pattern, serwist.pages.dev/docs/next/turbo; strategies customised)
/// <reference lib="esnext" />
/// <reference lib="webworker" />
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist';
import { CacheFirst, ExpirationPlugin, NetworkFirst, NetworkOnly, Serwist, StaleWhileRevalidate } from 'serwist';
declare global { interface WorkerGlobalScope extends SerwistGlobalConfig { __SW_MANIFEST: (PrecacheEntry | string)[] | undefined } }
declare const self: ServiceWorkerGlobalScope;

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,        // empty: additionalPrecacheEntries [] and globPatterns narrowed
  skipWaiting: true, clientsClaim: true,
  runtimeCaching: [
    { matcher: ({ url }) => url.pathname.startsWith('/api/'), handler: new NetworkOnly() },
    { matcher: ({ url }) => url.pathname.startsWith('/_next/static/'),
      handler: new CacheFirst({ cacheName: 'next-static', plugins: [new ExpirationPlugin({ maxEntries: 80, maxAgeSeconds: 7 * 86400 })] }) },
    { matcher: ({ url }) => url.pathname.startsWith('/icons/') || url.pathname === '/manifest.webmanifest',
      handler: new StaleWhileRevalidate({ cacheName: 'field-assets' }) },
    { matcher: ({ request, url }) => request.mode === 'navigate' && /^\/s\/[^/]+$/.test(url.pathname), // add /a/ if the spike passes
      handler: new NetworkFirst({ cacheName: 'field-shell', networkTimeoutSeconds: 3,
        plugins: [new ExpirationPlugin({ maxEntries: 4, maxAgeSeconds: 86400 })] }) },
  ],
});
serwist.addEventListeners();
```

### Provider in the field layout
```tsx
// components/field/SwRegister.tsx ('use client'), mounted in app/(field)/layout.tsx
import { SerwistProvider } from '@serwist/turbopack/react';
<SerwistProvider swUrl="/serwist/sw.js" options={{ scope: '/' }}
  cacheOnNavigation={false} reloadOnOnline={false} disable={process.env.NODE_ENV !== 'production'}>{children}</SerwistProvider>
```

### axe on a driver screen
```ts
import { AxeBuilder } from '@axe-core/playwright';   // [CITED: axe-core-npm README]
const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
expect(results.violations, JSON.stringify(results.violations.map((v) => v.id))).toEqual([]);
```

### CSP in next.config.ts
```ts
// Source: nextjs.org/docs/app/guides/content-security-policy ("Without Nonces"), extended for worker/manifest/connect
const dev = process.env.NODE_ENV === 'development';
const https = (process.env.APP_BASE_URL ?? '').startsWith('https:');
const csp = [
  "default-src 'self'", `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`, "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self'", "connect-src 'self'", "worker-src 'self'", "manifest-src 'self'",
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'", ...(https ? ['upgrade-insecure-requests'] : []),
].join('; ');
```

## State of the Art

| Old approach | Current approach | When | Impact |
|--------------|------------------|------|--------|
| `next-pwa`, `@serwist/next` webpack plugin | `@serwist/turbopack` route-handler SW | Serwist 9.2+ (package created 2025-07) | Works with Next 16 Turbopack default; dev SW is NetworkOnly |
| Lighthouse PWA category | removed in Lighthouse 12+ | 2024 | No PWA score; use manual installability check and the offline e2e |
| pnpm no release delay | pnpm 11+/12 default 24 h `minimumReleaseAge` | 2026-04 | Brand-new patch versions cannot be installed; pin |
| One free OpenRouter model forced tool call | models report `supports_tool_choice` per endpoint | 2026 | Use the endpoint table, not the model name |

**Deprecated/outdated for this phase:** STACK.md's Anthropic recommendation and Sonnet 5.5 stop-ship notes (D-01); `anthropic/claude-sonnet-5` examples in `.env.example` and SPEC section 16 should be replaced by a free-slug placeholder comment (no Anthropic slugs).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | All new npm packages are legitimate (slopcheck could not run; registry evidence only) | Package Legitimacy Audit | A malicious package in the dev toolchain; mitigated by the human-verify checkpoint |
| A2 | OpenRouter free daily cap resets at 00:00 UTC | Section 1 | Eval day planning off by hours |
| A3 | Failed (4xx/5xx) free calls may or may not count toward the 50/day cap (docs silent) | Section 1 | Budget estimate optimistic; keep the ledger conservative (count every attempt) |
| A4 | A forced `tool_choice` works with reasoning enabled on all three providers | Section 1 | Falls back to `auto` + content-JSON salvage (already planned) |
| A5 | The wire schema (`$schema`, `type` arrays, `anyOf`) is accepted by all three provider dialects | Section 1 | A 400 on first call; add the lenient dialect |
| A6 | Next 16 hydration takes the router canonical URL from `window.location`, so a token-free shell could work (option A) | Section 3 | Spike fails; ship option B |
| A7 | Playwright `context.setOffline` + `reload` is served by the SW in Chromium | Section 3 | Offline e2e needs another approach (route abort on the server origin) |
| A8 | The Render `cmr` DB user owns the tables so `DISABLE TRIGGER USER` works from the app | Section 8 | Button fails; fall back to the terminal script (already works from outside) |
| A9 | `particle-ai/particle-1:free` vision works despite its text-coding description | Section 1 | Model dropped at the smoke call |
| A10 | Lighthouse 13.6.0 runs with the Playwright Chromium path on Windows | Section 7 | Use Chrome DevTools Lighthouse manually |
| A11 | Seed-supplied fixed tokens from env are acceptable for the demo | Section 8 | Keep reprint-after-recreate instead |
| A12 | iOS evicts non-installed PWA storage after 7 days of non-use | Section 3 | Docs claim only; no code depends on it |

## Open Questions (RESOLVED)

1. **Offline shell interpretation (NFR-03).**
   - Known: `/s/<token>` HTML contains only the token and messages; API/status/verify responses are never cached in the proposed design.
   - Unclear: whether "token pages never cached" forbids a per-URL HTML entry.
   - Recommendation: spike the token-free shell (A) for half a day; if it needs more, ship the per-URL entry (B) and write the interpretation into SPEC. Decide `/a/*` coverage at the same time.
   - RESOLVED: plan 03-06 (token-free shell spike, with its checkpoint:decision for the per-URL fallback and `/a/*` coverage; the shipped interpretation is written into SPEC 24.14 by plan 03-13).
2. **OpenRouter account setup (human).** The user must create the key, set the free-model privacy option in the account settings (separate paid/free settings, `[CITED]`; toggle names unverified), and confirm the key has less than $10 of credit history. Without this no live eval is possible.
   - RESOLVED: D-19 (the key already exists in the user's local gitignored `.env`; the free-model privacy setting and the under-$10 credit check are the human-action checkpoint in plan 03-11 Task 1).
3. **What the in-pitch fallback really is.** A phone photo of a printed page cannot be matched to a recording. The honest fallback chain is: live → pre-processed records already in the inbox → mock. Confirm that this satisfies D-07, or accept an operator-only `?mock=<stem>`-style hint in replay mode (a client-supplied scenario; same trust level as mock mode today).
   - RESOLVED: D-17 (the honest fallback chain live, then pre-processed inbox records, then replay for fixture uploads only, then mock; no client-supplied scenario hint in replay mode; documented in docs/DEMO.md by plan 03-13).
4. **Token expiry defaults** for arrivals and capture links (Section 4). Suggest 7 days for office-created arrivals; keep the demo capture link unexpiring.
   - RESOLVED: D-20 (non-null defaults: arrival 7 days, capture link 90 days, via plan 03-04). Deviation from the research suggestion, accepted: the seeded Demo dock link is not unexpiring; it is renewed to now plus 90 days on every seed, which includes every demo reset.
5. **"18 px base font".** Interpreted as body default 18 px and no text under 16 px (UI-SPEC). Confirm, or require 18 px everywhere (would touch many `text-base` usages).
   - RESOLVED: D-20 (18 px body base, nothing under 16 px; enforced by the axe and size assertions of plan 03-08).
6. **Phone photos in git.** D-05 says nothing real is committed; printed invented CMRs are safe, but confirm the team is happy to commit 6 to 10 JPEGs (about 1 MB each after downscale).
   - RESOLVED: D-05 (phone-photo JPEGs of printed invented CMRs are committed, downscaled, EXIF stripped, invented content only; the user has not objected; plan 03-02).
7. **Devices available** for NFR-02 (not discussed): at least one Android Chrome and one iPhone with Safari 16 or newer.
   - RESOLVED: D-18 (an Android phone with Chrome and an iPhone with Safari are available; real-device checks are the human-verify checkpoint of plan 03-12, with the exact iOS version recorded in docs/DEVICES.md).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | everything | yes | v24.22.2 | none needed |
| pnpm | install | yes | 12.16.1 (24 h release-age default) | pin older versions |
| Docker | local Postgres, integration/e2e DBs | yes | 29.9.2 | none needed |
| Playwright chromium | e2e, Lighthouse chrome path | yes | chromium-1248 | none needed |
| Playwright webkit | iPhone project | **no** (not installed locally) | n/a | `pnpm exec playwright install webkit` |
| `OPENROUTER_API_KEY` | live eval and record | **no** (empty in local `.env`) | n/a | mock/replay only; blocks D-02, D-05, D-07 recordings until the user creates a key |
| `ORS_API_KEY` | route check | yes (set locally) | n/a | fixtures |
| Render dashboard access | DB date, env vars, recreate | user-only | n/a | human checkpoint |
| Real phones (Android, iPhone) | D-05 photos, NFR-02 | user-only | unknown | human checkpoint |
| slopcheck | package audit | **no** (pip install denied) | n/a | human-verify checkpoint |
| Network to openrouter.ai | catalogue queries | yes (public GET worked) | n/a | n/a |

**Missing with no fallback:** OpenRouter key, phones, Render dashboard (all human steps).
**Missing with fallback:** webkit browser (install), slopcheck (human gate).

## Validation Architecture

> `workflow.nyquist_validation` is `false` in `.planning/config.json`, so the formal Nyquist section is skipped. The orchestrator asked for a short verification map; this is it.

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest 5.0.5 (projects `unit`, `integration`), Playwright 1.64.1 (Pixel 7; add iPhone SE for WebKit subset) |
| Quick run | `pnpm test:unit` |
| Full suite | `pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e` |

### Success criterion to verification map
| Criterion / Req | Behaviour | Test type | Command / evidence | Human? |
|-----------------|-----------|-----------|--------------------|--------|
| Live model works (D-01, D-02, D-06) | safety gate: 0 false signatures, typed order ref found | script + committed report | `pnpm eval:extract --gate` per model → `fixtures/eval-reports/<slug>.json`, `docs/EVAL.md` | needs user's key and 2 days |
| Replay (D-07) | replay returns recorded raw, parser/pipeline identical, miss fails visibly | unit + integration | `tests/unit/extraction/replay.test.ts`, `tests/integration/extract-replay.test.ts` | no |
| NFR-01 latency | median < 30 s, p95 < 60 s reported | script | `scripts/report-latency.ts` against hosted DB; table in `docs/EVAL.md` | needs live key and hosted run |
| NFR-01 Lighthouse (report only) | mobile score recorded | manual cmd | `npx lighthouse@13.6.0 ...`, `docs/PERF.md` | run by a person |
| NFR-02 devices | camera capture on Android Chrome and iPhone Safari 16+ | manual checklist + Playwright iPhone SE subset | `docs/DEVICES.md` table with date, OS, browser, result | **yes, real phones** |
| NFR-03 offline shell | `/s/*` reload offline, no API/status/verify cached, queue still sends | e2e Chromium | `offline-shell.spec.ts` | one real-phone airplane-mode check |
| NFR-04 a11y | axe zero violations on every driver screen, 48 px, text floor | e2e | `a11y-driver.spec.ts` | manual pass for findings |
| NFR-05 i18n | NL/PL key, placeholder, plural parity; forbidden phrases | unit | `tests/unit/i18n-parity.test.ts`, `legal-labels.test.ts` | no (machine-translated by decision) |
| NFR-06 security | headers present, CSP no violations, rate limits 429, expiry | unit + e2e + integration | `security-headers.spec.ts`, `tests/unit/api/rate-limit.test.ts` extended, route integration tests | no |
| NFR-07 privacy | PRIVACY.md updated, no geolocation | doc review + grep test | source grep test for `geolocation` | doc review |
| NFR-08 logs | per-record latency and totalMs logged | unit | log-capture test on `runExtraction` | no |
| NFR-09 e2e | scenarios 1, 2, 5, 6 green in CI | CI | `.github/workflows/ci.yml` | no |
| D-13/D-16 demo | reset button works on the hosted app; smoke passes; DB recreated | e2e (local) + smoke (hosted) | `demo-reset.spec.ts`, `scripts/smoke-deploy.ts` | **yes: Render dashboard, hosted run, rehearsal** |

### Wave 0 Gaps
- [ ] `tests/unit/i18n-parity.test.ts`, NL/PL `field-*.spec.ts`
- [ ] `tests/e2e/helpers/a11y.ts` (`expectTargets48`, `expectTextFloor`, `expectOnePrimary`)
- [ ] Replay fixtures: `tests/fixtures/openrouter/completion-content-json.json`, a tiny recording set for unit tests
- [ ] Install gate: `@axe-core/playwright`, Serwist, WebKit browser

**Suggested ordering for the planner (15 days to 2026-12-02):** (W0) deps gate, parity and a11y helpers; (W1, calendar-critical) live client changes, eval script changes, `check:model --ping`, user creates key and phone photos, eval days 1 to 3, pick model, record; (W2) replay client + env + seeding + tests; (W3) NL/PL translation (independent, parallel); (W4) headers/CSP, limiters, expiry defaults, PRIVACY.md; (W5) service worker spike then build; (W6) a11y spec and fixes; (W7) reset button, DEPLOY/render.yaml edits, `docs/DEMO.md`; (W8) deploy with free model, hosted smoke, Lighthouse, device checklist, DB recreation rehearsal. Keep 2026-12-01 and 12-02 free of eval calls.

## Security Domain

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes (office, demo reset) | existing scrypt + `jose` session, login throttle; admin role for reset |
| V3 Session Management | yes | httpOnly sameSite=lax signed cookie (existing) |
| V4 Access Control | yes | `defineRoute auth: 'office:admin'`, page-level `requireOfficePage('admin')`, 404 when flag off |
| V5 Input Validation | yes | zod on every route (reset body `confirm: 'RESET'`), replay slug sanitiser (`/^[a-z0-9._-]+$/i`, no path separators) |
| V6 Cryptography | yes | sha256 for API keys and hashes, `crypto.randomBytes` tokens; no hand-rolled crypto |
| V8 Data protection | yes | invented data only to free endpoints; PRIVACY.md |
| V12/V14 Config and headers | yes | CSP and headers set, `poweredByHeader: false`, secrets only in env |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Destructive endpoint abused (CSRF, forged request) | Tampering/DoS | admin role + Origin check + typed confirmation + flag + single-flight |
| Replay recording path traversal via client-supplied scenario/stem | Tampering | regex-validated stems, index lookup only (never build a path from client input) |
| Service worker caching authenticated or token data | Information disclosure | explicit strategy list, `/api` NetworkOnly, no `defaultCache`, `cacheOnNavigation=false`, e2e cache-content assertion |
| Prompt injection from document text | Tampering | existing prompt rule 9; AI output never trusted, human approval (SPEC 24.4) |
| Free endpoint logs real data | Information disclosure | only invented fixtures, documented, no real photos in the repo or hosted DB |
| Token enumeration / polling flood | DoS | public GET limiter (new), 32-byte tokens |
| Daily-cap exhaustion by an abuser | DoS | upload limiter exists (30/min/IP); add record-level model-call cap awareness; capture still stores the original and flags failure |
| Inline script injection | Tampering | CSP with `'unsafe-inline'` is weaker; accepted for the prototype (documented), all user content rendered through React escaping, no `dangerouslySetInnerHTML` except our own QR SVG |

## Sources

### Primary (HIGH confidence)
- OpenRouter live API (queried 2026-11-17): `https://openrouter.ai/api/v1/models`, `/models/{slug}/endpoints` for the three candidate slugs
- Shipped package source of `@serwist/turbopack@9.5.15` (`dist/index.mjs`, `index.react.mjs`, `index.worker.mjs`, `index.react.d.mts`) read locally
- npm registry (`npm view`, downloads API) for serwist, @serwist/turbopack, @serwist/next, @axe-core/playwright, axe-core, esbuild, lighthouse, @lhci/cli
- Project codebase: `lib/extraction/*`, `lib/client/*`, `lib/jobs/*`, `lib/api/*`, `scripts/*`, `app/(field)/**`, `app/(office)/**`, `tests/e2e/*`, `messages/*`, `docs/PRIVACY.md`, `docs/DEPLOY.md`, `docs/PROGRESS.md`, `render.yaml`
- https://openrouter.ai/docs/api-reference/limits (free limits, 429 behaviour)
- https://nextjs.org/docs/app/guides/content-security-policy (static CSP without nonces)
- https://render.com/docs/free (Postgres 30 day expiry, 14 day grace, spin down)

### Secondary (MEDIUM confidence)
- https://serwist.pages.dev/docs/next/turbo and /getting-started (setup; dev-mode and scope pages not covered by the fetch, so verified from source instead)
- https://openrouter.ai/docs/guides/privacy/logging (separate paid/free privacy settings)
- https://github.com/dequelabs/axe-core-npm (AxeBuilder README)
- pnpm 11 release notes via web search (default `minimumReleaseAge` 1440 minutes): https://pnpm.io/blog/releases/11.0
- Playwright offline/SW community guides (web search, no official page fetched)

### Tertiary (LOW confidence)
- Provider-side behaviour of forced tool choice with reasoning, free-model vision quality, free-tier latency: not measurable without a key
- Google PageSpeed Insights unauthenticated quota (observed 429 once today)

## Metadata

**Confidence breakdown:**
- Standard stack: MEDIUM-HIGH. Versions and publish dates verified; legitimacy gate pending (slopcheck unavailable).
- Architecture (replay, reset, headers, i18n, e2e): HIGH. Based on reading the actual code and running audits.
- Service worker: MEDIUM. API facts verified from source; hydration behaviour of a shared shell and Playwright offline behaviour are unverified, hence the spike and fallback.
- Free-model behaviour and latency: LOW. Catalogue facts are HIGH, accuracy and speed are unknown until the first live call.
- Pitfalls: HIGH for codebase-derived ones, MEDIUM for provider-side ones.

**Research date:** 2026-11-17
**Valid until:** about 2026-11-24 for OpenRouter free slugs and limits (free catalogues change weekly); 30 days for the rest.
