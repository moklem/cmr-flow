# Phase 3: Live extraction, hardening and demo (pitch scope, Module B) - Context

**Gathered:** 2026-11-17
**Status:** Ready for planning

<domain>
## Phase Boundary

The prototype works with a real (free) vision model on real phones, meets the performance, accessibility, security and privacy bars for the Module B flow, and the pitch demo runs reliably from a resettable deployed instance. Scope is fixed by ROADMAP.md Phase 3 (NFR-01 to NFR-09; NFR-03 limited to `/s/*`, NFR-09 limited to four e2e scenarios). This phase was Phase 4 until the swap of 2026-11-17 (SPEC 24.13): Module A is not part of the pitch. Module A (`/c/*`, create-CMR, PDFs, e2e scenarios 3 and 4, demo step 4) belongs to Phase 4.

</domain>

<decisions>
## Implementation Decisions

### Live model and eval
- **D-01 (user, 2026-11-17):** **No Anthropic/Claude models.** The extraction model is a **free OpenRouter vision model** (prototype for a university project). This overrides the STACK.md recommendation of `anthropic/claude-sonnet-5`. The model is still chosen via `EXTRACTION_MODEL` (CLAUDE.md fixed decision: user-chosen slug, no `~...-latest` alias, no hard-coded model).
- **D-02:** **Compare three candidates and pick by eval table:** `google/gemma-4-31b-it:free`, `nvidia/nemotron-3.5-super-vl:free`, `particle-ai/particle-1:free` (all vision input, `tools` and `tool_choice` supported per OpenRouter `/models` on 2026-11-17; research must re-verify with `pnpm check:model` and `/models/{slug}/endpoints`). Do not use `openrouter/free` (a router that varies the model per call, breaks eval reproducibility). The winner is locked in `EXTRACTION_MODEL`. Other free vision slugs seen: `inclusionai/ling-3.2-flash:free`, `thinkingmachines/inkling-2-small:free` (no `tool_choice`), `dots-studio/dots-3-note-preview:free`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`, `google/gemma-4-26b-a4b-it:free`; fall back to these only if all three fail.
- **D-03:** **Stay at zero OpenRouter credit.** The free cap is about 20 requests/min and about 50 requests/day. The eval run is spread over two or more days (about 13 images per model, count retries and the 3.5 s spacing already in `scripts/eval-extraction.ts`). No $10 credit purchase.
- **D-04 (data policy):** **Free-tier slugs are allowed.** Free endpoints may log prompts, therefore **only invented fixtures and printed invented CMRs are ever sent** (docs/PRIVACY.md D-03 rule stays). The existing client default `provider.data_collection=allow` for free slugs applies; `PRIVACY.md` must state this plainly for the pitch.
- **D-05 (test images):** Besides the 10 generated fixtures, make **at least six phone photos of printed invented CMRs** (print the generated fixtures, fill some by hand, photograph with real phones, vary light and angle). They serve two purposes: live eval with real handwriting and blur, and **calibrating the client blur/brightness thresholds** (still uncalibrated per Phase 1 note and FR-B-06). Nothing real is ever photographed or committed.
- **D-06 (accuracy bar):** **Hard gate on safety fields only:** zero false signatures on the negatives and unsigned PODs (`not-a-cmr`, `pod-unsigned-100004`, other negatives) and the DSV order reference found on typed fixtures. All other fields are reported honestly in the `pnpm eval:extract` table (typed vs handwritten) with no open-ended prompt tuning. A model that fails the safety gate is dropped and the next candidate is tried.
- **D-07 (demo fallback):** Add a **recorded real-model replay mode**: the model's actual raw responses for the demo fixtures are saved once (from the live eval or a record script) and replayed through the normal parser and pipeline, so a stalled live call still shows real model output. It is a new `ExtractionClient` implementation next to mock and live (CLAUDE.md fixed decision allows swapping behind the interface; record the new mode in SPEC and `.env.example`, for example `EXTRACTION_MODE=replay`). Recorded responses are safe to commit because they come from invented fixtures. The env switch (mock or live) stays as the second line of defence.
- **D-08:** NFR-01 stays: median capture-to-extracted under 30 s, p95 under 60 s for a 2-page CMR, **measured and reported**; free models may miss it. Per-record extraction latency is logged (NFR-08, pino). If a free model cannot meet it, the table says so honestly instead of changing the target.

### Translations and accessibility
- **D-09 (user):** **NL and PL cover driver-facing screens only:** capture flow, arrival page, status page, verify page and the QR sheet. The office stays EN and DE (EN and DE must be complete everywhere).
- **D-10 (user, amends NFR-05 and ROADMAP criterion 3):** NL and PL are **translated by Claude with no human check**. The "spot-checked" wording is dropped from NFR-05 and the success criterion; docs and the pitch state plainly that NL and PL are machine-translated and not reviewed by a native speaker. Planner must update REQUIREMENTS.md NFR-05 and ROADMAP criterion 3 accordingly.
- **D-11:** Accessibility is verified by an **automated axe-core check in Playwright on each driver screen** (fails on WCAG AA contrast and label problems) plus a Playwright assertion that interactive elements are at least 48 px and the base font is 18 px, with one primary action per screen. A manual pass fixes what these find.
- **D-12 (amends ROADMAP criterion 2):** **Lighthouse mobile is reported, not a hard gate.** Run it on the deployed Render URL, record the score in docs, fix cheap wins (image sizes, caching, unused code). Render Free cold starts and CPU make 80 uncertain, so it does not block the phase.

### Pitch day setup
- **D-13 (dates from the user, 2026-11-17):** **First test run: 2026-12-02. Final presentation: 2026-12-09.** Phase 3 must be demo-ready for the test run, which leaves about 15 days from today; the rest until 12-09 is for fixes found in the test run and rehearsal. The creation date of the free Render Postgres was never recorded (`docs/DEPLOY.md` section 4 still says "pending"); Phase 1 deployed between 2026-11-03 and 2026-11-10, so it expires between about 2026-12-03 and 2026-12-10, i.e. **right at the test run and possibly before the presentation**. Plan: read the real creation date in the Render dashboard first and record it in DEPLOY.md and PROGRESS.md; then **recreate the database on 2026-12-03 or 12-04, right after the test run** (new expiry about 2027-01-02, covers 12-09) and re-seed the demo records. If the dashboard shows an expiry before 12-02, recreate before the test run instead. The new capture-link and arrival QR tokens change on recreate, so reprint any QR sheets afterwards.
- **D-13a (schedule constraints from D-13):** the live model comparison (about 50 requests/day cap, three models over at least two days), the printed-CMR phone photos, the real-device checks (Android and iPhone) and the Render env set-up (`EXTRACTION_MODEL`, `EXTRACTION_MODE`, replay recordings) must finish before 2026-12-02. The planner orders work so the replay recordings and the pre-processed demo records exist before the test run.
- **D-14:** **Hosting stays Render Free plus keep-alive** (web service + free Postgres, Frankfurt). Warm the service up before the pitch; keep the existing keep-alive pinger and GitHub workflow running. No paid tier.
- **D-15:** **The demo opens with the arrival QR code** (SPEC 24.12): truck arrives, driver scans its individual `/a/<token>` QR (terminal and gate shown), takes one picture after the consignee signs, clerk sees it in Needs review and approves. The pitch demo script is SPEC section 21 steps 1-3, 5, 6 rewritten around this opening; step 4 (Module A) is out. Document the final script in `docs/` (for example `docs/DEMO.md`) and note it in SPEC.
- **D-16:** **Demo reset: existing `pnpm db:reset-demo` plus an admin-only reset button in the office** that triggers it from the hosted app without a terminal, and seeds the pre-processed demo records (real model output via replay or earlier live runs) so the inbox is never empty. The button must be admin-only, CSRF-protected, behind `ALLOW_DEMO_RESET=true` and a typed or explicit confirmation, because the reset truncates records with immutability triggers disabled. Webhook subscriptions, API keys, capture links and office users survive as in the current script.

### Post-research updates (2026-11-17, user-confirmed where marked)
- **D-13b (corrects D-13, from RESEARCH.md):** `docs/PROGRESS.md` already records the free Postgres as created **2026-11-03, expiring 2026-12-03**, one day after the test run (time of day unknown). So **do not wait until 12-03/04**: recreate the database on the **evening of 2026-12-02 after the test run, or earlier** (a DB created 12-02 expires about 2027-01-01 and covers 12-09), and re-seed the demo records. The Render service was created through the Render connector, not the Blueprint, so the new `DATABASE_URL` is set by hand. `render.yaml` and `docs/DEPLOY.md` currently say `ALLOW_DEMO_RESET` must stay `false` on the hosted instance; that conflicts with D-16 and must be rewritten.
- **D-17 (user):** The in-pitch fallback is **pre-processed inbox records (real free-model output seeded via replay) plus replay for fixture uploads**; the env switch to mock stays as the last resort. Replay matches by explicit scenario, filename stem, exact sha256, then perceptual hash; a camera photo of a printed page cannot be matched and a miss fails visibly (never invents values). Recordings come from the eval run itself (`--record`) so no request is spent twice.
- **D-18 (user):** Real devices available for NFR-02: **an Android phone (Chrome) and an iPhone (Safari 16+)**. Real-device checks (camera capture, offline queue, install) are part of this phase and must be done before 2026-12-02.
- **D-19 (user):** The OpenRouter key has been supplied and set in the local gitignored `.env` only. It must never be written to any committed file, plan, log or doc. Setting it on Render and enabling the OpenRouter privacy setting that allows free-model prompt logging are human steps for the user (plan them as a checkpoint); the user keeps purchased credit under $10 so the free limits stay at 20/min and 50/day.
- **D-20 (planner defaults accepted from RESEARCH.md, open for the checker):** 18 px base font means body text at 18 px with a 16 px minimum for any text (fix the two `text-sm` spots); service worker uses a spike with a fallback so the cached shell cannot serve a stale token (`cacheOnNavigation` and `reloadOnOnline` off, token pages never cached, serwist pinned 9.5.13); arrival and capture-link expiry get non-null defaults chosen by the planner; public GET lookups get rate limits; CSP is the documented static `'unsafe-inline'` form gated on an https `APP_BASE_URL`; `@axe-core/playwright` 4.14.0; every new package goes through one human-verify checkpoint.

### Claude's Discretion
- **Security and privacy defaults (NFR-06, NFR-07):** not discussed; follow SPEC section 15 and NFR-06 wording: random expiring tokens, rate and size limits (several already exist), CSP and security headers via `next.config.ts` (allow Scalar on `/api-docs`; no map tiles needed because the Leaflet map is deferred), hashed API keys (done), retention config, `docs/PRIVACY.md` updated for the free-model data policy, EU hosting, geo consent and retention.
- **Offline shell scope (NFR-03):** not discussed; roadmap default is a service worker caching the app shell for `/s/*` only, token pages never cached, offline queue stays in the page context (iOS has no Background Sync). Whether the arrival page `/a/<token>` also gets the shell is the planner's call (SPEC 24.12 says it has no service worker today); do not widen scope if it adds risk. STACK.md recommends `@serwist/turbopack` with `next build --webpack` + `@serwist/next` as the escape hatch.
- **Real-device matrix (NFR-02):** use the phones the team has; at minimum one Android Chrome and one iPhone Safari 16+ for camera capture, with results recorded in docs. Which devices are available was not discussed.
- Exact tool-choice mode per model (`forced` vs `auto`), prompt wording, eval report layout, replay file format and location, file layout of the new mode, axe rule set, CI wiring for the four e2e scenarios (SPEC section 20 nos. 1, 2, 5, 6).

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Requirements and scope
- `.planning/ROADMAP.md` - Phase 3 goal, scope note and five success criteria (note D-10 and D-12 amend criteria 2 and 3)
- `.planning/REQUIREMENTS.md` - NFR-01 to NFR-09 (NFR-03 and NFR-09 scoped; NFR-05 needs the D-10 amendment)
- `.planning/PROJECT.md` - core value, constraints, key decisions
- `CLAUDE.md` - fixed stack and principles (honest legal wording, AI not trusted blindly, extraction behind `ExtractionClient`)
- `docs/SPEC.md` section 16 (extraction), 18 (eval and fixtures), 20 (testing, the four e2e scenarios kept), 21 (demo script), 15 (security), 24.4 (human approval), 24.8 to 24.13 (amendments; 24.12 arrival QR, 24.13 phase swap)

### Research
- `.planning/research/STACK.md` - extraction via OpenRouter, provider routing and data policy, tool_choice caveats, `@serwist/turbopack` service worker notes, PWA/offline queue notes, iOS storage limits, Windows/phone testing (HTTPS tunnel)
- `.planning/research/PITFALLS.md` - known pitfalls

### Docs to update
- `docs/PRIVACY.md` - free-model data policy, retention, EU hosting
- `docs/DEPLOY.md` - Render Free limits, DB expiry (section 4), keep-alive (section 3)
- `docs/PROGRESS.md` - milestone note at the end of the phase

### Prior phases
- `.planning/phases/01-kernel-and-module-b-walking-skeleton-deployed/01-CONTEXT.md` - kernel, extraction client decisions (D-01..D-03 there), data-collection default for free slugs
- `.planning/phases/02-office-completeness-route-checker-and-external-api/02-CONTEXT.md` - API, webhooks, KPI, capture links

### External (live checks at plan time)
- OpenRouter `https://openrouter.ai/api/v1/models` and `/models/{slug}/endpoints` - free vision slugs, `supported_parameters`, `supports_tool_choice`
- OpenRouter limits for free models (about 20 req/min, about 50/day without credit)

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `lib/extraction/` (`client.ts` interface, `openrouter.ts` live client, `mock.ts`, `bootcheck.ts`, `parse.ts`, `pipeline.ts`, `prompt.ts`, `salvage.ts`, `dates.ts`): the live client, boot check and mock exist; the replay mode is a third implementation behind the same interface.
- `scripts/eval-extraction.ts` (`pnpm eval:extract`) and `fixtures/eval-report.json`: per-field, typed vs handwritten and false-signature reporting already work (currently mock, 99/99 trivially). `scripts/check-model.ts` (`pnpm check:model`) verifies the slug and tool_choice support.
- `fixtures/cmr-images/` (10 generated images with `.expected.json`: clean POD, blurred, legacy, no-ref, reservations, unsigned, not-a-cmr, pickup) and `scripts/make-fixture-cmrs.ts`: base for the live eval and the replay recordings.
- `scripts/demo-reset.ts` (`pnpm db:reset-demo`, env-gated `ALLOW_DEMO_RESET`), `scripts/smoke-deploy.ts`, `scripts/tamper-demo.ts`: demo reset and smoke pieces for the admin reset button and demo script.
- `lib/legal/labels.ts` plus the forbidden-phrase test: single legal wording module (NFR-05).
- `messages/{en,de,nl,pl}/*.json`: EN has 15 namespaces; NL and PL only have `arrival` and `captureSheet` so far.
- `.github/workflows/ci.yml` (lint, typecheck, unit, Playwright chromium) and `keepalive.yml`; `tests/e2e/*.spec.ts` (scan-pod-clean, scan-pod-unsigned, office-edit-verify, tamper, capture-offline, arrival-capture, api-v1 and more): the four kept scenarios map to existing specs.
- `render.yaml`, `docs/DEPLOY.md`: deployment blueprint and Free-tier limits.

### Established Patterns
- Single mutation kernel is the only writer; the extraction pipeline goes through it (`lib/extraction/pipeline.ts`); approval stays human-only (SPEC 24.4).
- Pure, unit-tested functions; no network in unit tests; fixtures committed, only invented data.
- Offline queue lives in the page context (idb), not Background Sync (iOS).
- All UI strings through next-intl; legal wording through `lib/legal`.

### Integration Points
- `next.config.ts` has only `nosniff` and `Referrer-Policy` headers: CSP and further headers go here.
- `app/manifest.ts` exists with no service worker and no icons; the service worker and icons are new.
- `.env` currently has `EXTRACTION_MODE=mock`, `EXTRACTION_MODEL` empty, `EXTRACTION_TOOL_CHOICE=auto`; the free slug and, for the hosted demo, the Render env variables must be set.
- Admin office layout/role check for the reset button; `ALLOW_DEMO_RESET` guard in env.

</code_context>

<specifics>
## Specific Ideas

- User constraint stated plainly: "I don't want to use any of the claude/Anthropic models. I want to use a free model, because this is just a prototype for a uni project." Planner and researcher must not propose Anthropic slugs.
- The pitch should be able to say honestly: free model, free hosting, NL and PL machine-translated, route checker advisory, scanned paper CMR is a "verified digital copy".
- Pitch story opens at the terminal gate with the arrival QR (matches the real DSV process described in SPEC 24.12).

</specifics>

<deferred>
## Deferred Ideas

- Paid OpenRouter credit or a paid model for better accuracy (user chose zero credit)
- Paid Render tier for the pitch week
- Human review of NL and PL translations
- NL and PL for the office screens
- Offline shell for `/a/<token>` if it is not trivial (planner's call, otherwise later)
- Module A items: `/c/*` offline shell, e2e scenarios 3 and 4, demo step 4, FR-P-02 PDF cover page (Phase 4)

</deferred>

---

*Phase: 3-Live extraction, hardening and demo (pitch scope, Module B)*
*Context gathered: 2026-11-17*
