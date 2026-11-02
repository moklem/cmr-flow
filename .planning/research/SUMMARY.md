# Project Research Summary

**Project:** CMR Flow (CMR digitalization prototype for DSV)
**Domain:** Road-freight CMR digitization: vision-AI capture of paper CMRs and proof of delivery (POD), digital CMR creation (eCMR-ready), route-based e-CMR validity checker, back office, REST API and webhooks
**Researched:** 2026-11-02
**Confidence:** MEDIUM-HIGH (versions and OpenRouter capabilities verified live; no live LLM call yet because no OpenRouter key exists; legal and iOS details are MEDIUM)

Detail lives in `STACK.md`, `FEATURES.md`, `ARCHITECTURE.md`, `PITFALLS.md` in this folder. This summary was assembled from the synthesizer agent's report; nothing in the "Decisions needing user approval" section has been applied to CLAUDE.md, SPEC.md or PROJECT.md unless noted.

## Executive Summary

A document-digitization product with a thin eCMR-ready creation side. Build a single Next.js 16 monolith with Postgres as the only stateful dependency (data, `bytea` blobs, pg-boss queue). Keep the HTTP layer thin over pure, unit-tested domain functions (zod CMR schema, hash-chained audit, validation and matching, route rules engine). The key structural rule is a single write path, a "mutation kernel" (`cmrService.mutate()`), which locks the parent `CmrRecord` row and writes version, audit event, projection columns, webhook outbox rows and follow-up jobs in one transaction. Module B (paper POD capture) is the main scenario and the first vertical slice; Module A, the route checker and the API hang off the same kernel.

Main risks:
1. Default extraction model and OpenRouter slug do not work as the SPEC describes.
2. "Original image never altered" conflicts with server-side re-encoding.
3. Hash chain breaks on timestamp precision and on the proposed locking scheme.
4. Free Render tier cannot host in-process workers.
5. AI is over-trusted at the money point (box 24 triggers invoicing and subcontractor payment): gate auto-approval on independent signals, not model confidence.

Scope is the other major risk: about 60 "must" requirements for a ~2 week prototype. Recommended: vertical slices in demo-value order, deploy to Render at the end of phase 1, explicit downgrades.

## Key Findings

### Recommended Stack
Fixed by CLAUDE.md; research pins versions (verified on npm 2026-11-02):
- Node 24 LTS (ARCHITECTURE said 22; either satisfies pg-boss 12 / Vitest 5), Next.js 16.4.4, React 19.3.1, TypeScript ~5.9.3 (not 7.x: typescript-eslint rejects it), Tailwind 4.3.3, zod 4.6.7 (single source for validation, OpenAPI, model tool schema via `z.toJSONSchema()`).
- Prisma 7.10.1 + `@prisma/adapter-pg` pinned exactly (npm `latest` for `prisma` is `8.0.0-rc.29`). Prisma 7 needs `prisma.config.ts`, `prisma-client` generator with `output`, driver adapter.
- PostgreSQL 17, pg-boss 12.38.0 (`createQueue()` before use, handlers receive job arrays, `fromPrisma(tx)` gives a transactional outbox).
- OpenRouter via plain `fetch` (needs `provider` object, raw usage and provider id for the audit record, own retry control).
- Libraries: `canonicalize` (RFC 8785), `jose` + Node scrypt, `rate-limiter-flexible`, `resend` (HTTPS mail) behind a `Mailer` interface, `idb`, `signature_pad`, `@serwist/turbopack`, `leaflet` + `react-leaflet` (dynamic, ssr false), hand-written canvas preprocessing, `sharp` (validation and derived copies only), `pdf-lib` + `@pdf-lib/fontkit` with embedded Noto Sans (standard fonts crash on Poznań/ł/ą), modular `@turf/*` 7.4.0, `@asteasolutions/zod-to-openapi` 9.1.0, Scalar React.
- Geo: Natural Earth 50m with `ISO_A2_EH`, bbox index per polygon part, single-pass 1 km interpolator (`@turf/along` in a loop took 11 s).

### Expected Features
SPEC design matches industry pattern (extraction, confidence routing, exception-only review). Research found gaps G1-G12.

**Must:** Module B end to end; hash-chained audit, versions, `/v` verify, tamper demo; route rules engine with 10 seeded verdicts and Serbia date logic; Module A (prefill, stepper, signatures, PDF+QR, QR/email/print, consignee signing); REST API, keys, signed webhooks, OpenAPI. Cheap gap fixes: G1 re-scanned printed CMR links back by `publicId`; G2 order-level `podStatus` + `dsvOrderId/origin/captureMoment/podComplete` in webhook payload; G3 `NOT_A_CMR` guard; G4 duplicate detection; G5 void; G6 rejection + re-scan on driver status page; G7 final PDF emailed and kept on device.

**Should:** claim-deadline chip and waiting-time evidence (G11), Benelux pilot info text, seal numbers (G8), link revoke (G9), webhook delivery log + test event (G10).

**Defer/demote:** Module A offline stepper, live viewfinder, perspective crop, OTP/eIDAS signatures, Fraunhofer mapping; live ORS + Leaflet polish (pure engine with cached fixtures is the must); 24-box grid editor becomes a read-only status map; EN+DE complete, NL/PL model-translated; settings page and retention job.

**Anti-features:** legal equivalence / eFTI claims, driver accounts, unauthenticated order lists on field pages (G12), auto-correcting unreadable values.

### Architecture Approach
Delivery (thin) → services → pure domain; adapters behind interfaces: `Storage`, `ExtractionClient` (mock/OpenRouter), `RouteProvider` (ORS/fixture), `Mailer`. Key sharpenings: single mutation kernel; lock parent `CmrRecord` row; app-generated millisecond `at` hashed exactly as stored; head hash published in receipts/webhooks/PDF footer; unguessable `statusToken` + `captureKey` for idempotent upload; mutable `draft` for Module A wizard; `reviewStatus = NONE` for digital drafts; projection columns for inbox; `resolveRoute()` (IO, cached) split from `evaluateRoute()` (pure). Components: mutation kernel, pure domain, extraction pipeline (impure call → stored raw output → pure post-processing), pg-boss bootstrap via `instrumentation.ts` (globalThis singleton, nodejs only), capability-token access checked in a data-access layer, webhook dispatcher (outbox, stored body, HMAC, SSRF guard), route services.

### Critical Pitfalls
1. **AI trusted at the money point.** Model self-reports 0.9+; driver confirms own proof of payment. Gate auto-approval on exact order-ref match, validators, order comparison; no example values in prompt; cropped box 24 with acknowledgement; `POD_SIGNATURE_DISPUTED` never auto-approved; negative fixtures; ~10 % sampled audit.
2. **Hash chain fails after DB round-trip or under concurrency.** Use `canonicalize`, app-generated ms ISO `at`, hash object with `cmrId`, `v`, `prevHash`; lock parent row; 20-way concurrent `mutate()` test and real DB round-trip test.
3. **Output schema too large** (`{value,confidence,source}` on ~60 leaves triples tokens and exceeds strict-mode limits): flat wire schema, non-strict tool, zod validation, one retry, check `finish_reason`.
4. **Duplicate or lost PODs on bad signal:** client UUID idempotency key, per-page sha256, timeouts, receipt only after server ack; iOS has no Background Sync and may evict storage after 7 days.
5. **Legal over-claiming:** one `legalLabels` module, forbidden-phrase test, verify page says "integrity check passed", rule engine compares `transportDate` as string and fails closed on unknown countries (Serbia 2026-11-02 regression test).
Also: immutability triggers block seeds/tests/demo reset (fresh DB, scripted `DISABLE TRIGGER`, `BEFORE TRUNCATE` trigger); PII must stay out of the hashed payload; service worker must not cache token pages, `/api`, `/v`, RSC; `proxy.ts` silently truncates bodies over 10 MB on upload routes.

## Decisions Needing User Approval

CLAUDE.md says fixed decisions must not change without asking.

| # | Contradiction | Recommended resolution | Affects |
|---|---|---|---|
| D1 | Default model and forced tool call: Sonnet 5.5 / Opus 5.5 / Haiku 5.5 return HTTP 400 on forced `tool_choice`; OpenRouter metadata shows `supports_tool_choice` false for all Sonnet 5.5 endpoints. `anthropic/claude-sonnet-5` supports it at the same price. | Default `EXTRACTION_MODEL=anthropic/claude-sonnet-5` forced; `EXTRACTION_TOOL_CHOICE=forced\|auto`; in auto mode instruct, zod-validate, retry once; compare models with `pnpm eval:extract`. | CLAUDE.md, SPEC FR-B-10, §16 |
| D2 | OpenRouter slug uses a dot for minor versions (`anthropic/claude-sonnet-5.5`), not `-5-5`. | Dotted slugs; never `~...-latest` alias; boot check against `/api/v1/models/{slug}/endpoints`. | CLAUDE.md, SPEC §16, `.env.example` |
| D3 | "Original never altered" vs NFR-06 "re-encode with sharp". | Original = exact bytes received, hashed and stored untouched; server only validates; derived copies are separate `FileRef`s. | SPEC NFR-06 |
| D4 | Render Free sleeps after 15 min (kills worker), free Postgres expires, SMTP blocked. | Paid always-on web service + Postgres (Frankfurt), Resend over HTTPS. Cost decision. | `render.yaml` |
| D5 | Audit locking and timestamps (lock last event; DB `now()` precision). | Lock parent row; app-generated ms `at`; hash one canonical object; publish head hash; call it tamper-evident. | SPEC FR-T-01/02 |
| D6 | Prisma `latest` is an RC. | Pin 7.10.1. | package.json |
| D7 | Strict/structured outputs exceed Anthropic limits (24 optional, 16 union). | Non-strict tool from `z.toJSONSchema()`, validate, retry once; flat wire schema mapped to §8. | SPEC §8, FR-B-10 |
| D8 | Data-model changes: `statusToken`, `captureKey`, `draft`, `reviewStatus=NONE`, projection columns, `pipelineState`, queues `extract, route, webhook, email`. | Accept. | SPEC §7 |
| D9 | Webhook retry owner. | App-controlled schedule `[60,120,240,480,960,1920]` s, delivery row is the log. | FR-API-03 |
| D10 | PII in immutable chain. | Pseudonymous `actorRef` in chain; readable data in mutable `ActorProfile`. | SPEC Actor |
| D11 | SPEC §2 lets dock staff create CMRs without login (needs open order list). | Create CMRs from office UI/API only. | SPEC §2, FR-A-01 |
| D12 | Minor: Node 24; model copy up to 2400 px; one multipart POST per capture; blur check ~1024 px; pure TS trigram scorer; `@serwist/turbopack` with fallback. | As listed. | misc |
| D13 | Repo path on Windows is long with spaces/comma; pnpm store may exceed 260 chars. | Work in a short path (e.g. `C:\dev\cmr-flow`) or enable long paths; add `.gitattributes` eol=lf. | dev environment |

Already applied: switch from direct Anthropic API to OpenRouter (user decision 2026-11-02), in CLAUDE.md and SPEC.md.

## Implications for Roadmap

User wants 2-4 coarse phases, ~1 plan each. Suggested structure (from ARCHITECTURE.md):

### Phase 1: Kernel + Module B walking skeleton, deployed (M0 + M1 + M2 + M3 + minimal M4)
Scaffold/CI/`render.yaml`; Prisma schema with triggers; zod §8 + flat wire schema; canonical/chain/verify with 20-way concurrency test; mutation kernel; Postgres `Storage`; pg-boss bootstrap; `ExtractionClient` (OpenRouter-shaped mock + live); pure validation/matching/`evaluate()`; idempotent upload; field PWA (capture, quality gate, offline queue, confirm, POD hint, receipt); minimal office (login, inbox, detail with versions/audit, approve/reject); `/v/{token}`; `tamper-demo.ts`; 10 seeded orders; minimal fixtures; i18n from first component; deploy to Render at phase end. Day-1 spikes: Next 16 + Turbopack + pg-boss + Prisma 7; concurrency; Render skeleton; iPhone capture + IndexedDB; Serwist + Turbopack. Gap fixes G3, G4, G6.

### Phase 2: Office completeness, route checker, external API (rest of M4 + M5 + M7)
Pure rules engine and countries-crossed first (3 recorded GeoJSON fixtures, 10 seeded verdicts, Serbia regression); ORS + Fixture providers; map/banner; orders page with `podStatus`; capture QR sheets; KPIs; CSV; office edit; `api/v1`; API keys; webhook dispatcher; OpenAPI; G2, G9, G10.

### Phase 3: Module A (M6)
Prefill, `draft` + guided stepper (read-only paper grid), signatures, issue + PDF (embedded TTF), QR/email/print, consignee signing, delivery into `evaluate()`; G1, G5, G7, G8.

### Phase 4: Live extraction, hardening, demo (M8)
Live OpenRouter smoke test and tuning, `eval:extract` reliability table, negative fixtures and real phone photos, translations, PWA polish, CSP, rate limits, Playwright suite, `demo:reset`, `docs/PRIVACY.md`, final deploy. Can be compressed into phases 1-3 for a three-phase plan; phases 1 and 2 must not merge.

### Research Flags
- Phase 1: Serwist + Turbopack offline for token routes (LOW), pg-boss bundling, real-device iOS capture/IndexedDB, blur threshold calibration.
- Phase 2: ORS ferry/shuttle behaviour (`waycategory` bit 8 also covers `shuttle_train`), snapping `radiuses`, quotas, legal wording of R3/R4.
- Phase 3: standard patterns apart from pdf-lib fonts.
- Phase 4: HIGH; cannot be planned in detail until the live spike supplies latency, tokens, provider and accuracy.

## Confidence Assessment

| Area | Confidence | Notes |
|------|------------|-------|
| Stack | MEDIUM-HIGH | Versions verified; no live LLM call yet; Serwist/Turbopack and ORS quotas MEDIUM/LOW |
| Features | MEDIUM | Vendor marketing sources; no independent extraction-accuracy evidence |
| Architecture | MEDIUM-HIGH | Concurrency reasoning must be proven by the 20-way test |
| Pitfalls | MEDIUM-HIGH | Legal dates HIGH; Belgium status, 2026 accessions, Directive reading MEDIUM/LOW |

## Gaps to Address
- Extraction behaviour on OpenRouter unverified (no key); mock must return an OpenRouter-shaped response so the real parser runs in both modes.
- EU data residency: real EU in-region routing is Business/Enterprise only; ZDR can be requested, not promised; say so in `docs/PRIVACY.md`.
- Verify legal facts before demo: Belgium and 2026 accessions on UNTC; party count (42 in data file vs one briefing calling Serbia the 43rd); Directive 2020/1057 Art. 1(11)-(12); reword R3 as industry reading.
- Extraction accuracy targets (90 % typed, 75 % handwritten) untested.
- Blur threshold needs real phone photos.
- Whether DSV's subcontractor terms accept a scanned POD is a business-case question.
- Orders 100006/100007 date logic must be re-checked against the actual demo date.

---
*Research completed: 2026-11-02*
*Ready for roadmap: after decisions D1-D13 (D1-D7 and D10 before Phase 1 starts)*
