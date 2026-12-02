# CLAUDE.md: CMR Digitalization App (student prototype for DSV)

## What this project is
A working prototype of a **mobile web app plus back-office API** that turns road-freight CMR consignment notes into checked, searchable records the moment DSV first handles them. The goal is **less back-office work**: today staff scan, type and archive paper CMRs by hand.

- **Module A: Create.** A digital CMR is pre-filled from a DSV order, completed and signed on the phone at pickup, shared by QR code, email or print, and signed by the consignee at delivery.
- **Module B: Digitize** (the main scenario). A photo of a paper CMR is read by a vision AI model, validated, matched to the DSV order and flagged. **The key document is the signed CMR after delivery (proof of delivery, box 24)**, which triggers invoicing and subcontractor payment.
- **Route checker.** It says whether a trip can run on the digital CMR alone or needs a paper print. It works from a real truck route, the countries crossed and a dated rules data file.
- **Back office.** A review queue where a clerk decides every record the system does not approve automatically (match with the DSV order of at least 0.80 and no hard-stop flag, SPEC 24.15), edits with an audit trail and a CSV export.
- **API.** REST plus signed webhooks so DSV's systems can pull records and receive events.

Context: DSV (Danish logistics group) runs an asset-light road model. Transport is driven by **subcontracted hauliers**, so the person holding the phone is usually **not a DSV employee**. DSV also runs warehouses and a European terminal network. DSV currently uses no eCMR provider.

**The full requirements are in `docs/SPEC.md`. Read it before starting any milestone.** Requirement IDs (FR-B-03 etc.) are referenced in commits and tests.

## Fixed decisions (do not change without asking)
- **Stack.** Next.js (App Router) with TypeScript (strict), Tailwind CSS, installable PWA. API routes live in the same app.
- **Data.** PostgreSQL with Prisma, and a pg-boss job queue on the same database. Files are stored in Postgres (`bytea`) behind a `Storage` interface so they can move to S3 later.
- **Extraction.** A vision model via **OpenRouter** (OpenAI-compatible chat completions API, `OPENROUTER_API_KEY`) with structured output via a tool call. The model is **chosen by the user in env `EXTRACTION_MODEL`** (any OpenRouter vision-capable slug; OpenRouter uses dotted versions). The client is capability-driven: `EXTRACTION_TOOL_CHOICE=forced|auto` (some models reject a forced tool call; in `auto` mode instruct, zod-validate and retry once), a boot-time check against OpenRouter's `/models/{slug}/endpoints`, and a flat wire schema mapped to SPEC §8. Changed from direct Anthropic API on 2026-11-02 at the user's request: no Anthropic key available. Keep the client behind an `ExtractionClient` interface with a mock mode (`EXTRACTION_MODE=mock`). **Phase 3 amendment (user decision D-01, 2026-11-17):** the model is a **free non-Anthropic OpenRouter vision model**, chosen by the committed eval in `docs/EVAL.md` (the line starting `Locked setting:` names it); no Anthropic or Claude slug is used and the Anthropic-oriented example default is superseded. A third mode, `EXTRACTION_MODE=replay`, re-scores committed recordings of real model responses (invented fixtures only) without a model call; it feeds the pre-processed demo records and the optional fallback (`EXTRACTION_FALLBACK=replay`) after a live transport error.
- **Routing.** OpenRouteService (`driving-hgv`) for geocoding and route geometry. Countries crossed come from Natural Earth admin-0 polygons and Turf.js point-in-polygon.
- **Libraries.** pdf-lib (PDF), qrcode, signature_pad, next-intl (EN, DE, NL, PL), Vitest (unit), Playwright (e2e).
- **Hosting.** Render web service plus Render PostgreSQL, Frankfurt region (EU). `render.yaml` blueprint.
- **Package manager.** pnpm. Docker Compose for local Postgres.
- **Version pins (2026-11-02).** Node 24, TypeScript ~5.9.3, Prisma 7.10.1 (not the 8.x RC), pg-boss 12.x, zod 4.x, Next 16.x. See `docs/SPEC.md` §24 for amendments from research (audit-chain locking, mutation kernel, extra columns, added requirements G1-G7).

## Principles
1. **Usability over identity.** Field users (drivers, dock staff) get **no login and no install**. They open a link or scan a QR code. Paper has no identity check either. We record *who said they were whom* (typed name, device ID, time), not verified identity.
2. **Integrity over identity.** The original image (the exact bytes received from the client, hashed on receipt) is never altered; derived copies are separate files. Every change creates a new version. The audit log is append-only and **hash-chained**.
3. **AI is not trusted blindly.** Every extracted field carries a confidence score. Results are validated by rules and against DSV orders, and a human confirms key fields. Never invent a value: unreadable means `null` with low confidence.
4. **Rules are data.** e-CMR party lists, EU members and route rules live in `data/*.json` with `checkedOn` dates and sources. Do not hard-code countries in logic.
5. **Be honest about legal status.** Call a scanned paper CMR a **"verified digital copy"**. Call the Module A output a **"digital CMR (eCMR-ready)"**. Never label anything a legally equivalent eCMR or a certified eFTI platform. Route checker output is **advisory**.
6. **Mobile-first, harsh conditions.** Old Android and iOS Safari, sunlight, gloves, bad signal. Touch targets ≥ 48 px, high contrast, offline capture queue.
7. **No real personal data in the repo.** Fixtures and seeds use invented companies, people and plates. **One documented exception (user decision 2026-12-02, SPEC 24.16):** the pitch order `DSV-RD-2026-100011` names the real shipper A.I.R. Distillations (public business address) and the acting driver Moritz Klement (a team member); its consignee, plates and goods are invented. These files never go to a model: they live in `prisma/seed-data/pitch-orders.ts` and `fixtures/pitch/`, not in `fixtures/cmr-images/`.

## Domain cheat-sheet
- A CMR has 24 boxes (IRU 2007 model). **Box numbers differ between form layouts** (IRU 2007 vs. the older 24-box template, where reservations are box 18, not box 8). Internally, map fields **by meaning and Convention article**, not by printed number. See SPEC §8.
- Key boxes for the back office:
  - 1 sender, 2 consignee, 3 taking over (place, date, times), 4 place of delivery
  - 8 carrier's reservations
  - 10–15 goods (packages, weight, ADR)
  - 18 plates, customs numbers and the DSV order ref
  - 22 / 23 sender and carrier signatures
  - **24 consignee receipt: signature, stamp, place, date, times and reservations = proof of delivery**
- The e-CMR Protocol has 42 parties as of 2026-10-30. **Belgium has only signed**, so it is not a party. Serbia is in force from **2026-11-02**. The route checker must evaluate against the **transport date**.
- eFTI: from 2027-07-09, EU authorities must accept freight data from **certified** eFTI platforms. We are not one.

## Commands (create these in M0)
```
pnpm dev            # Next.js dev server
pnpm db:up          # docker compose up -d postgres
pnpm db:migrate     # prisma migrate dev
pnpm db:seed        # seed orders, API key, back-office users
pnpm test           # vitest
pnpm test:e2e       # playwright
pnpm eval:extract   # run extraction on fixtures and print field accuracy
pnpm lint && pnpm typecheck
```

## Working agreements for Claude Code
- Work milestone by milestone (SPEC §22). Finish each with passing tests and a short note in `docs/PROGRESS.md`.
- Write the route rule engine and the hash chain as **pure, unit-tested functions** before any UI.
- Keep secrets in `.env` (gitignored) and keep `.env.example` up to date.
- Validate all API input with zod. Generate the OpenAPI document from the zod schemas.
- All UI strings go through next-intl. No hard-coded English in components.
- If a requirement is unclear or conflicts with these principles, stop and ask. Don't guess silently.
- After a decision changes, update `docs/SPEC.md` (and this file if it is a fixed decision).

<!-- GSD:project-start source:PROJECT.md -->
## Project

**CMR Flow: CMR Digitalization App (student prototype for DSV)**

A working prototype of a mobile web app plus back-office API that turns road-freight CMR consignment notes into checked, searchable records the moment DSV first handles them. Module A creates a digital CMR (eCMR-ready) from a DSV order. Module B reads a photo of a paper CMR with a vision AI model, validates it, matches it to the DSV order and flags problems. A route checker says whether a trip can run on the digital CMR alone. A back office handles review (automatic approval at an order match of at least 80 %, a clerk for the rest), edits and export, and a REST API with signed webhooks connects DSV's systems.

It is built by the project team "Efficient Documentation Handling" (TIDE course, University of Antwerp) for case company DSV (Danish logistics group, asset-light road model with subcontracted hauliers). The person holding the phone is usually a subcontracted driver, not a DSV employee. The full requirements live in `docs/SPEC.md`.

**Core Value:** A signed paper or digital CMR after delivery (proof of delivery, box 24) becomes a checked, order-matched digital record within a minute of DSV first touching it, with no manual typing in the back office.

### Constraints

- **Timeline**: Demo-ready within about 2 weeks of 2026-11-02 — drives vertical slices, mock extraction mode, and ruthless ordering of "must" before "should"
- **Tech stack**: Next.js App Router + TypeScript strict + Tailwind PWA; PostgreSQL + Prisma + pg-boss; pdf-lib, qrcode, signature_pad, next-intl, Vitest, Playwright; pnpm; Docker Compose for local Postgres — fixed decisions in CLAUDE.md
- **Extraction**: vision model via OpenRouter (OpenAI-compatible API) with a tool call; the user picks the model in `EXTRACTION_MODEL`; client is capability-driven (`EXTRACTION_TOOL_CHOICE=forced|auto`) because some models reject a forced tool call; no direct Anthropic key — user decision 2026-11-02; since 2026-11-17 (D-01) a free non-Anthropic model locked by `docs/EVAL.md`, plus `EXTRACTION_MODE=replay` for recorded real responses
- **Routing**: OpenRouteService `driving-hgv`; countries from bundled Natural Earth polygons + Turf point-in-polygon
- **Hosting**: Render web service + Render PostgreSQL, Frankfurt (EU), `render.yaml` blueprint
- **Data/privacy**: no real personal data in repo; fixtures use invented companies, people and plates; EU hosting; geo only with consent
- **Integrity**: original images never altered; every change is a new version; audit log append-only and hash-chained, enforced by DB triggers
- **Usability**: field users get no login and no install; touch targets ≥ 48 px, base font 18 px, offline capture queue, iOS Safari 16+ and Chrome Android ≥ 2021
- **Honesty**: scanned paper CMR = "verified digital copy"; Module A output = "digital CMR (eCMR-ready)"; never "legally equivalent eCMR" or "certified eFTI"; no DSV logo or branding
- **Rules as data**: e-CMR parties, EU members and route rules in `data/*.json` with `checkedOn` dates and sources; no hard-coded countries in logic
- **Process**: pure, unit-tested functions for route rules engine and hash chain before any UI; zod validation on all API input; all UI strings via next-intl
<!-- GSD:project-end -->

<!-- GSD:stack-start source:research/STACK.md -->
## Technology Stack

## STOP-SHIP FINDINGS (read first)
### 1. The default model forbids the "forced tool call" the spec relies on (HIGH confidence)
- Anthropic's docs (define-tools, "Forcing tool use") state that **Claude Sonnet 5.5, Opus 5.5, Fable 5.1 and Mythos 5.1 return HTTP 400** for `tool_choice: {"type":"any"}` and `{"type":"tool",...}`. Only `auto` and `none` work. OpenRouter's migration guide says the same for Chat Completions (`tool_choice: "required"` and `{"type":"function",...}` both 400).
- OpenRouter's own endpoint metadata agrees: for `anthropic/claude-sonnet-5.5` **every one of the 10 endpoints** reports `supports_tool_choice: {auto:true, none:true, required:false, function:false}`. Same for `claude-haiku-5.5` on OpenRouter, even though Anthropic's docs say Haiku 5.5 still accepts forced use. Trust the OpenRouter flag, because that is what the gateway will do.
- `anthropic/claude-sonnet-5` (previous generation, same price: $2 / $10 per M tokens) reports `required:true, function:true` on **all 10 endpoints**. Forced tool calls work there. A forced call also skips thinking, which helps the 30 s median latency target (NFR-01).
- FR-B-10 and the fixed decision in CLAUDE.md ("forced tool call") therefore only hold on Sonnet 5 / Opus 5, not on the current default.
### 2. The OpenRouter slug in SPEC §16 is wrong (HIGH confidence)
- SPEC / CLAUDE.md use `anthropic/claude-sonnet-5-5` (hyphens) and `claude-sonnet-5-5`. That is the *Anthropic first-party API* id format.
- The OpenRouter slug format uses a **dot for the minor version**: `anthropic/claude-sonnet-5.5`, `anthropic/claude-haiku-5.5`, `anthropic/claude-opus-5.5`. Major-only versions have no dot: `anthropic/claude-sonnet-5`. Verified from `https://openrouter.ai/api/v1/models` on 2026-11-02.
- Alias `~anthropic/claude-sonnet-latest` exists. Do **not** use it: it silently moves to a new model and breaks eval reproducibility.
- Add a startup check (and a `pnpm check:model` script) that `GET https://openrouter.ai/api/v1/models/{slug}/endpoints` returns 200 and logs `supports_tool_choice`.
### 3. Strict / structured-output mode cannot take the full CMR schema (HIGH confidence)
### 4. `CLAUDE.md`: "original image never altered" conflicts with NFR-06 "re-encode with sharp" (design decision, HIGH confidence it conflicts)
### 5. Render Free tier cannot run this app (HIGH confidence)
## Recommended Stack
### Runtime and Core Framework
| Technology | Version (verified 2026-11-02) | Purpose | Why / Notes | Confidence |
|---|---|---|---|---|
| Node.js | **24 LTS** (24.22.x; v26 is also LTS now) | Runtime | Everything below needs >=22.12 (pg-boss 12, vitest 5). Prisma 7 needs `^20.19 \|\| ^22.12 \|\| >=24`. Set `NODE_VERSION=24` on Render and `.nvmrc`. | HIGH |
| pnpm | 12.x (`corepack enable`, pin via `packageManager`) | Package manager | Fixed. Approve native builds (`pnpm approve-builds`) for `sharp`, `esbuild`, `@prisma/engines` if prompted. | MEDIUM |
| Next.js | **16.4.6** | App Router, API routes | Turbopack is the default for `dev` AND `build`. `next lint` is removed (run `eslint .`). `middleware.ts` is renamed `proxy.ts` (Node runtime only). Request params/cookies are async. | HIGH |
| React / react-dom | 19.3.1 | UI | Required by react-leaflet 5, Scalar. | HIGH |
| TypeScript | **~5.9.3** (pin; do NOT take `latest` 7.0.2) | Language | npm `latest` is TS 7.0.2 (native port) but `typescript-eslint@8.72.1` peers `<6.1.0`. 6.0.3 also works with the toolchain; 5.9.3 is the zero-risk pick for a 2-week build. | MEDIUM |
| Tailwind CSS | 4.3.3 + `@tailwindcss/postcss` 4.3.3 | Styling | CSS-first config (`@import "tailwindcss"`; `@theme` for the high-contrast tokens). Min 48 px targets via a `min-h-12` convention. | HIGH |
| zod | **4.6.7** | Validation, single source of schemas | Both OpenAPI libs below require zod ^4. Native `z.toJSONSchema()` feeds the extraction tool. | HIGH |
### Database and Queue
| Technology | Version | Purpose | Why / Notes | Confidence |
|---|---|---|---|---|
| PostgreSQL | **17** (local `postgres:17` image = Render `postgresMajorVersion: "17"`) | Data, blobs, jobs | Keep local and Render majors identical. `pg_trgm` not needed (see "What NOT to Use"). | HIGH |
| Prisma (`prisma` CLI + `@prisma/client`) | **7.10.1** (pin both exactly) | ORM, migrations | npm `latest` for `prisma` is **8.0.0-rc.29** while `@prisma/client` latest is 7.10.1. Do **not** let `pnpm add prisma` resolve to the RC; pin `7.10.1`. | HIGH |
| `@prisma/adapter-pg` | 7.10.1 | Driver adapter (mandatory in Prisma 7) | Prisma 7 has no built-in engine connection: you must pass `new PrismaPg({connectionString})` to `new PrismaClient({adapter})`. | HIGH |
| `pg` | 8.23.1 | Postgres driver | Shared by adapter and pg-boss. | HIGH |
| pg-boss | **12.38.0** | Job queue (`extract`, `route-check`, `webhook`, `pdf`) | Needs Node >=22.12, PG >=13. API verified from the shipped `.d.ts`: `new PgBoss({connectionString, schema, max, migrate, supervise, schedule})`, `await boss.start()`, **`await boss.createQueue(name, opts)` before `send`/`work`**, `boss.work(name, opts, async (jobs) => ...)` where the handler receives an **array** of jobs, `boss.stop({graceful})`. Must attach `boss.on('error', ...)`. | HIGH (API), MEDIUM (v12 schema-migration details) |
| `dotenv` | 18.0.9 | Env loading for CLI | Prisma 7 no longer auto-loads `.env`; `prisma.config.ts` must `import "dotenv/config"`. | HIGH |
### Prisma 7 specifics (differ from most tutorials)
- Config lives in **`prisma.config.ts`** (`defineConfig({schema, migrations:{path, seed}, datasource:{url: env("DATABASE_URL")}})`), not in `package.json#prisma`.
- Use `generator client { provider = "prisma-client"; output = "../src/generated/prisma" }` and import from `.../generated/prisma/client` (note the `/client`). Add the output dir to `.gitignore` and run `prisma generate` in `postinstall`/build.
- Immutability triggers (FR-T-05): `pnpm prisma migrate dev --create-only`, then hand-edit the SQL (`CREATE FUNCTION reject_mutation() ... RAISE EXCEPTION`; `BEFORE UPDATE OR DELETE ON "AuditEvent"/"CmrVersion"/"FileRef"`). Prisma keeps hand-written SQL in migrations. Put `.gitattributes` with `* text=auto eol=lf` in the repo root so Windows CRLF does not change migration checksums.
- `Bytes` returns `Uint8Array` (not `Buffer`). Wrap with `Buffer.from(u8)` before sharp/hashing.
- Singleton: cache the client on `globalThis` outside production (HMR).
- Run `prisma migrate deploy` as Render's `preDeployCommand`, not at app start.
- pg-boss creates its own schema (`pgboss`, possibly version-suffixed in v12; do not hard-code the name). Prisma only manages `public`, so there is no drift. Keep the pool small (`max: 5` for pg-boss, `max: 10` for Prisma's adapter) so both fit the Render plan's connection limit.
- Hash-chain gotcha (FR-T-02): `AuditEvent.at @default(now())` gives **microsecond** precision in Postgres but JS `Date` has milliseconds. If the hash includes `at`, set `at` in application code, hash the exact ISO-8601 string, and store that same value. Never hash a value the DB generated. Also store only plain JSON in `payload` (no `Date`, `undefined`, `BigInt`), because `jsonb` normalizes key order and number formatting and `verifyChain` re-reads it from `jsonb`.
### Starting pg-boss from Next.js `instrumentation.ts`
- `register()` runs once per server start and must finish before requests are served. Guard with `NEXT_RUNTIME === 'nodejs'` and **dynamic import** so the edge build never sees pg-boss.
- It does not run during `next build`. It does run again if you restart `next dev`; guard the singleton with `globalThis.__boss ??= ...`.
- **The instrumentation bundle and route handlers are separate module graphs.** A module-level `const boss = new PgBoss()` exported from a file is instantiated twice. Expose `getBoss()` backed by `globalThis` and call it from both the worker bootstrap and the route handlers that call `send()`.
- Add `serverExternalPackages: ['pg-boss', '@prisma/adapter-pg']` to `next.config.ts`. `pg`, `pino`, `pino-pretty`, `sharp`, `@prisma/client`, `thread-stream` are already on Next's default external list, `pg-boss` is not (verified against Next's `server-external-packages.jsonc`).
- Call `createQueue` for all four queues on every boot (it is idempotent). Handle `SIGTERM` with `boss.stop({graceful:true})` so Render deploys do not strand jobs.
- Capture endpoint safety (FR-B-09): record insert and `send('extract')` are two writes. If the process dies between them the record stays `PROCESSING` forever. Add a pg-boss scheduled sweep (every minute) that re-enqueues `PROCESSING` records older than 2 minutes with no job.
- Render runs one instance on a single web service, so an in-process worker is fine. If the plan is ever scaled to 2+, pg-boss tolerates multiple workers, but any in-memory rate limiter does not (see below).
### Extraction (vision AI through OpenRouter)
| Technology | Version | Purpose | Why / Notes | Confidence |
|---|---|---|---|---|
| **Plain `fetch`** to `https://openrouter.ai/api/v1/chat/completions` | n/a | LLM client | Recommended over the `openai` SDK. We need the non-standard `provider` object, per-call `AbortSignal.timeout`, raw `usage`/`id` for the audit record, and OpenRouter-style errors that arrive as HTTP 200 bodies. The OpenAI SDK's types reject unknown body fields (needs casts) and its built-in retries would double-retry on top of our FR-B-12 retry logic. A 60-line typed wrapper with zod-validated responses is simpler and testable. | MEDIUM-HIGH |
| `openai` (alt.) | 7.47.0 | Only if the team prefers SDK ergonomics | Works with `baseURL: 'https://openrouter.ai/api/v1'`; pass `provider` via the `extra_body`-style cast and set `maxRetries: 0`. | MEDIUM |
| `@anthropic-ai/sdk` | do not install | n/a | No Anthropic key (user decision); OpenRouter is OpenAI-schema only. | HIGH |
| Topic | Fact | Source |
|---|---|---|
| Image limits | Up to 600 images per request on 1M-context models; max 8000x8000 px; **max 10 MB (base64) per image on Claude API, 5 MB on Bedrock**; formats JPEG/PNG/GIF/WebP; stricter per-image dimension cap only above 20 images. Our 4 pages x <=2400 px JPEG (about 0.5-1.5 MB each) are far inside every limit. | platform.claude.com vision docs |
| Resolution | Models 4.7+ read up to **2576 px long edge / 4784 visual tokens**; older standard tier 1568 px. Our 2400 px cap is right for the new models; a 2400x1700 page costs roughly 5k tokens. Do not go below 1568 for handwriting. | vision docs |
| Image order | Put images before the text instruction; label the page order in text. | Anthropic guidance |
| Price (OpenRouter, per M tokens) | sonnet-5: $2 in / $10 out; sonnet-5.5: $2 / $10 (adaptive thinking at `high` by default adds output tokens); haiku-5.5: about $0.10 / $0.50; EU-pinned endpoints (`amazon-bedrock/eu-west-1`, `google-vertex/europe`) cost about 10 % more. | OpenRouter `/models`, `/endpoints` |
| ZDR endpoints | For sonnet-5 and haiku-5.5: Bedrock (global, eu-west-1, us-east-1) and Vertex (global, us, europe) are on OpenRouter's ZDR list. Anthropic-direct and Azure are **not**. For sonnet-5.5: the same Bedrock/Vertex set. | OpenRouter `/endpoints/zdr` |
| Provider routing fields | `provider.zdr` (bool), `data_collection: "deny"`, `require_parameters`, `allow_fallbacks`, `order`, `only`. `order`/`only` accept a base slug (`amazon-bedrock`) or a region-qualified tag (`amazon-bedrock/eu-west-1`, documented pattern `provider[/variant][/region]`). Request fails 404 if no provider satisfies `only` + account policy. | openrouter.ai/docs provider routing |
| EU data residency | OpenRouter's real EU in-region routing (`https://eu.openrouter.ai`) is a **Business/Enterprise** feature. A student account cannot assume it; pinning to EU endpoints via `order` is best effort. Document in `docs/PRIVACY.md` (NFR-07). | OpenRouter docs |
| Thinking | 5.5 models: adaptive thinking is always on (`high` default on Sonnet 5.5); `reasoning.effort:"none"` and `enabled:false` return 400 on Sonnet 5.5. Control cost/latency with `reasoning: {effort: "low"}`. Thinking and output share `max_tokens`, so a low `max_tokens` can return no tool call (`finish_reason: "length"`). Sonnet 5: forced tool calls skip thinking. | OpenRouter 5.5 migration guide |
| Refusal / truncation | Check `finish_reason`; `length` means truncated JSON, `refusal`-style stops can still be HTTP 200. Treat missing/invalid tool call as `EXTRACTION_FAILED` after one retry at lower resolution (FR-B-12). | Anthropic structured-output docs |
| Errors | OpenRouter can return upstream errors as HTTP 200 with an `error` object, or `choices[0].finish_reason === 'error'`. Parse defensively. | OpenRouter docs (MEDIUM) |
| Prompt caching | Adds cost savings only above the min cacheable size; the system prompt + schema are static, so mark them with `cache_control` only if a measurement shows >1k-token prefix. Not needed for the demo. | LOW |
| Reliability | Tool-call arguments for a large nested schema are **not guaranteed valid** without strict mode. Plan for: zod `safeParse` -> one retry -> `EXTRACTION_FAILED`. Never repair by guessing; a missing field becomes `{value:null, confidence:0}`. | HIGH (follows from Stop-Ship #3) |
### Supporting Libraries
| Library | Version | Purpose | When / Notes | Confidence |
|---|---|---|---|---|
| `next-intl` | 4.14.9 | i18n (EN/DE/NL/PL, FR/RO keys) | **Use "without i18n routing"**: locale from a cookie in `i18n/request.ts` (`getRequestConfig` reading `cookies()`), no `/de/...` prefixes. QR codes and capture links must stay stable and the PWA cache needs one URL per screen. No proxy/middleware needed. Wrap `children` in `NextIntlClientProvider`. Augment `AppConfig` with `Locale` for typed keys. Write `Accept-Language` detection once on first visit (FR-B-02) and set the cookie. | HIGH |
| `@asteasolutions/zod-to-openapi` | **9.1.0** | OpenAPI 3.1 from zod | Matches the SPEC's named library. v8+ targets zod 4; `.meta({id,...})` works, `extendZodWithOpenApi` only needed for `.openapi()`/extension. Use `OpenApiGeneratorV31` (nullable becomes `type:[X,"null"]`). Use `schema.nullable()` not `z.nullable(schema)` for registered refs (known `$ref` gap). Unknown types throw `UnknownZodTypeError`, so avoid exotic zod types in API-facing schemas. Register paths with `registry.registerPath`, serve JSON from `/api/v1/openapi.json`, also write `docs/openapi.yaml` in a `pnpm openapi:gen` script. | HIGH |
| `zod-openapi` (alt.) | 6.0.2 | Same job, no registry object, 3.1 only | Valid alternative; more compact. Not chosen only because the SPEC names `zod-to-openapi`. | MEDIUM |
| `@scalar/api-reference-react` | 0.9.87 | Docs UI at `/api-docs` | Bundled (no CDN), so no CSP hole. The route-handler variant `@scalar/nextjs-api-reference` 0.12.15 (peers next ^15/^16, react ^19) loads Scalar from a CDN script and needs `script-src https://cdn.jsdelivr.net` in CSP. Pick the React package in a client page. Swagger UI is heavier and has no advantage here. | MEDIUM |
| `serwist` + `@serwist/turbopack` | 9.5.13 (both), plus `esbuild` | Service worker | **Next 16 builds with Turbopack; `@serwist/next` is a webpack plugin and fails the build** ("webpack config found" error). Use `@serwist/turbopack`: `withSerwist` in `next.config`, route handler `app/serwist/[path]/route.ts` using `createSerwistRoute({swSrc:'app/sw.ts', useNativeEsbuild:true, additionalPrecacheEntries:[{url:'/~offline', revision}]})`, `app/sw.ts` with `defaultCache` from `@serwist/turbopack/worker`, `<SerwistProvider swUrl="/serwist/sw.js">` from `@serwist/turbopack/react` in the root layout, manifest via `app/manifest.ts`. Dev-mode SW behavior is undocumented on the Turbopack page: disable the SW in `next dev` and test offline with `next build && next start`. Fall back to `next build --webpack` + `@serwist/next` if Turbopack integration blocks you (keep this as the escape hatch). | MEDIUM |
| `idb` | 8.0.4 | IndexedDB wrapper | Offline capture queue. Store pages as **ArrayBuffer + mime**, not `Blob` (older iOS Safari builds had blob-in-IDB failures; ArrayBuffer is safe everywhere). Record shape: `{id, status, attempts, nextAttemptAt, meta, pages[]}`. | MEDIUM |
| `sharp` | 0.35.5 | Server-side image validation / derived copies | Node >=20.9; prebuilt Windows and Linux binaries, no compiler. Auto-externalized by Next. Use `.metadata()` for validation, `.rotate()` only on derived copies, set `limitInputPixels` and `failOn: 'error'`. | HIGH |
| `pdf-lib` | 1.17.1 | PDF render | Fixed. **Last release 2022; stable but unmaintained.** Maintained fork `@cantoo/pdf-lib` 2.x is a drop-in if you hit a bug. **Critical gotcha:** the 14 standard PDF fonts only encode WinAnsi. `Poznań`, `ł`, `ą`, Cyrillic, etc. throw `WinAnsi cannot encode`. Seed order 100002 goes to Poznań. You **must** `pdfDoc.registerFontkit(fontkit)` and embed a TTF (Noto Sans or Inter, OFL, ship the file in `assets/fonts/`, load with `fs.readFile` at runtime; fine on Render since it is not serverless). Add `@pdf-lib/fontkit`. | HIGH |
| `@pdf-lib/fontkit` | 1.1.1 | Unicode fonts in pdf-lib | See above. | HIGH |
| `qrcode` | 1.5.4 (+ `@types/qrcode` 1.5.6) | QR | Server: `QRCode.toBuffer`/`toDataURL` for PDF and API `driverQrPngUrl`. Client: `toCanvas` for full-screen QR. Use error-correction level `M`, minimum 8 px per module for dock printing. | HIGH |
| `signature_pad` | 5.1.4 | Signature capture | Gotchas: scale canvas by `devicePixelRatio` and re-init on resize/orientation change (data is cleared on resize; call `toData()`/`fromData()` to preserve); `touch-action: none` on the canvas; export PNG at 2x for PDF. Wrap in a client component, never import in a Server Component. | HIGH |
| `leaflet` + `react-leaflet` | 1.9.4 + 5.0.0 (+ `@types/leaflet` 1.9.22) | Route map (FR-R-05) | react-leaflet 5 needs React 19 (OK). Leaflet touches `window` at import: load the map component with `next/dynamic(..., {ssr:false})` inside a Client Component; import `leaflet/dist/leaflet.css` there. **Do not use the default `L.Marker` icon**: bundlers break the image URLs. Use `CircleMarker`/`divIcon`. OSM tile policy: set attribution, low volume only (fine for a demo), allow `https://*.tile.openstreetmap.org` in CSP `img-src`. | HIGH |
| `pino` | 10.4.0 (+ `pino-pretty` 13.2.0 dev) | Logs (NFR-08) | Both on Next's default external list. In dev, give pino a **synchronous pretty stream** (`pino(opts, pretty({colorize:true}))`) rather than `transport:` to avoid worker-thread issues under Turbopack. In prod log JSON to stdout (Render collects it). Add `redact` for `authorization`, `x-api-key`, base64 payloads. Never log images or full extraction output at info. | MEDIUM-HIGH |
| `@turf/along`, `@turf/boolean-point-in-polygon`, `@turf/length`, `@turf/bbox`, `@turf/helpers`, `@turf/simplify` | 7.4.0 each | Geo | Import the modular packages, not umbrella `@turf/turf` (large, pulls everything). `@turf/simplify` for the ~200-point display geometry (SPEC says Douglas-Peucker; this is it). See geo notes below. | HIGH |
| `canonicalize` | 5.1.0 | RFC 8785 canonical JSON (FR-T-01) | Use it instead of a hand-rolled sort: it handles number serialization the same way `JSON.stringify` does and is a published standard. Wrap in `lib/audit/canonical.ts` and unit-test with fixtures. | MEDIUM |
| `jose` | 6.2.15 | Signed session cookie (back office) | `SignJWT`/`jwtVerify` with `SESSION_SECRET`, `httpOnly`, `secure`, `sameSite=lax`. Simpler than a full auth library for env-defined users. | HIGH |
| Node `crypto.scrypt` | built-in | Password hashing | Zero dependency, no native build on Windows/Render. Store `scrypt$N$salt$hash`. (`@node-rs/argon2` 2.2.2 is a fine alternative: prebuilt and auto-externalized by Next.) | HIGH |
| `rate-limiter-flexible` | 11.2.3 | Rate limits on public endpoints (NFR-06) | `RateLimiterMemory` is enough for one Render instance. Switch to its Postgres store if scaled out. Key on IP + token. Behind Render's proxy read the client IP from `x-forwarded-for` (first hop). | MEDIUM |
| `resend` | 6.37.0 | Email over HTTPS | Required path on Render Free (SMTP ports blocked). | HIGH |
| `nodemailer` | 10.3.1 | SMTP fallback | Behind a `Mailer` interface, selected by `SMTP_URL` vs `RESEND_API_KEY`. | HIGH |
### Development Tools
| Tool | Version | Purpose | Notes |
|---|---|---|---|
| Vitest | 5.0.5 (+ `@vitest/coverage-v8` 5.0.5) | Unit/integration | Needs Node ^22.12 or >=24. Rule engine, hash chain, matching, canonical JSON, webhook HMAC, countries-crossed on stored GeoJSON routes: all pure, no network. Integration tests: a separate Postgres DB (`cmr_test`) and `prisma migrate deploy` in global setup. |
| Playwright | `@playwright/test` 1.64.1 | E2E | Install `chromium` and `webkit`. Projects: `Pixel 7` (Chromium) and `iPhone 14` (WebKit) for the NFR-02 matrix. Upload via `setInputFiles` on the file input (no camera needed). Offline test: `context.setOffline(true)`. Service-worker behavior in WebKit under Playwright is limited, so test the SW on Chromium only and the IndexedDB queue logic on both. Run against `next build && next start`, never `next dev`. |
| ESLint | 10.14.0 + `eslint-config-next` 16.4.6 + `typescript-eslint` 8.72.1 | Lint | Flat config. Run `eslint .` (Next 16 removed `next lint` and no longer lints in `next build`). `eslint-config-next` peers eslint >=9. |
| Prettier | 3.9.10 | Format | |
| `tsx` | 4.23.15 | Run `scripts/*.ts` | seed, eval, tamper demo, fixture generator, openapi:gen. |
| `@types/node` | `^24` | Types | Match the Node major, not the npm `latest` (26.x). |
## Client-side image preprocessing (FR-B-04..07): write it, do not add libraries
- **Orientation/EXIF:** Safari 13.1+ and Chrome 81+ apply EXIF orientation when an image is decoded for `<img>`/`drawImage` by default (CSS `image-orientation: from-image`). So: `createImageBitmap(file)` (or `img.decode()`), draw onto a canvas at the target size, `canvas.toBlob(cb, 'image/jpeg', 0.85)`. The output has correct pixels and no EXIF. If a test device rotates wrongly, pass `createImageBitmap(file, {imageOrientation:'from-image'})`. `exifr` 7.1.3 is only needed if you must *read* GPS or orientation explicitly; skip it.
- **Resize:** compute scale so `max(w,h) <= 2400` and, if the short side is under 1000, flag low resolution (FR-B-06). Step down in two passes if the scale is under 0.5 to keep text sharp (single huge downscale aliases thin handwriting). 
- **Blur:** convert the 512 px downscale to grayscale, run a 3x3 Laplacian, compute variance. Threshold is empirical: calibrate on the 6+ real phone photos the SPEC requires, make it a constant in one file, and log the value on `QUALITY_OVERRIDE`. Pure function `laplacianVariance(gray: Uint8ClampedArray, w, h): number`.
- **Brightness:** mean luminance of the same buffer.
- **iOS Safari limits:** canvas is capped at about 16.7 megapixels (4096x4096) and iOS can silently return a blank canvas above it. A 12 MP photo (4032x3024) is under the cap. Decode with `createImageBitmap` + `resizeWidth/resizeHeight` where available to avoid allocating the full-size canvas, and set `canvas.width = canvas.height = 0` after use to release memory on old devices. `OffscreenCanvas` only arrives in Safari 16.4, and the target is "16+", so use a regular `<canvas>` (or feature-detect).
- **HEIC:** with `<input accept="image/*" capture="environment">` iOS Safari hands JPEG to the page. Do not add `heic2any` 0.0.4 (unmaintained, 1+ MB).
- **Not recommended:** `browser-image-compression` 2.0.2 (does resize+EXIF but re-encodes in a worker with its own quality loop, hides what happens to text sharpness, and gives no blur metric), OpenCV.js (about 8 MB), `tesseract.js` (no OCR in this product).
- **Main-thread cost:** the Laplacian on 512 px is under 10 ms. Resizing a 12 MP image takes 100-400 ms on old Android, so show a spinner and do pages sequentially, not in parallel (memory).
## Offline queue and PWA (FR-B-08, NFR-03)
- **Background Sync does not exist on iOS Safari** (Chromium only; MDN/WebKit confirm no support; WebKit bug 201866 open). Design the queue in the **page context** with `idb`, triggered by: app open, `visibilitychange` to visible, the `online` event, and a backoff timer (5 s, 15 s, 45 s, up to 5 min, jittered). Optionally also register `SyncManager` where available as a progressive enhancement; do not depend on it.
- `navigator.onLine` lies on weak signal (true while nothing gets through). Treat *upload failure* (fetch timeout via `AbortSignal.timeout(30000)`, network error, 5xx) as the truth, and use `navigator.onLine === false` only to skip attempts.
- Make uploads **idempotent**: client-generated `clientCaptureId` (UUID) in the multipart body and a unique constraint server-side, so a retry after a lost response does not create a second `CmrRecord`.
- **iOS Safari evicts script-writable storage (IndexedDB, SW registrations, Cache API) after 7 days of no use for sites not installed to the home screen.** Edge case for a driver who captured something and never reopened the app. Show "N captures waiting" prominently, call `navigator.storage.persist()` when available, and encourage Add-to-Home-Screen (installed PWAs are exempt) without requiring it (principle 1: no install).
- **Service worker and dynamic token URLs:** the precache cannot list `/s/<token>` or `/c/<token>` since tokens are unbounded. Make the field routes **thin client-rendered shells** whose HTML does not depend on the token (token read from `useParams`, data fetched client-side and cached in IDB). Then one `NetworkFirst` navigation route with a short timeout (3 s) falls back to the cached shell for `/s/*` and `/c/*`. RSC payload caching for dynamic routes is the part most likely to bite; budget a spike in M3. (LOW confidence: not verified against Serwist's Turbopack package with Next 16.)
- `manifest`: `display: "standalone"`, `start_url` must not carry a token, 192/512 and a maskable icon, `theme_color` high contrast. Lighthouse PWA/perf check on a throttled 4G profile (NFR-01).
- Service worker is served at `/serwist/sw.js`, so the default scope would be `/serwist/`. Set the `Service-Worker-Allowed: /` response header and pass `scope: "/"` in `SerwistProvider` options (verify; Serwist's docs example uses this path). Without it the SW will not control `/s/*`.
## Geo: Natural Earth + Turf + OpenRouteService
- `ne_50m_admin_0_countries.geojson` from `nvkelso/natural-earth-vector` is **3.08 MB, 242 features**, parses in about 130 ms. `ISO_A2_EH` is populated for FR, NO, XK (Kosovo) and all small states (MC, VA, SM, LI, AD, MT, LU all present). Only Somaliland, N. Cyprus and Siachen are `-99` in `ISO_A2_EH`. `ISO_A2` is `-99` for FR/NO/XK, confirming the SPEC's choice of `ISO_A2_EH`. Add a test asserting no feature used by the rules has `-99`.
- **Index per polygon part, not per feature.** France's feature is a MultiPolygon that includes overseas territories, so its feature-level bbox spans the globe and defeats the bbox prefilter. The benchmark below used 1620 per-part bboxes.
- **PIP performance is a non-issue: 1460 samples took 108 ms** (about 74 us each) with a bbox prefilter plus `booleanPointInPolygon`. Tested on a synthetic Antwerp-Nuremberg-Budapest-Belgrade line: `BE@0 NL@97 DE@123 CZ@715 AT@793 HU@987 SK@1007 HU@1060 RS@1299`. Note the BE->NL->DE sequence is the straight-line result, not a road route; real ORS output will differ.
- **The trap is `@turf/along`, not point-in-polygon.** `along(line, d)` walks the line from the start on every call. On a realistic 25,000-vertex HGV geometry, 1,459 calls at 1 km spacing took **11.1 seconds** (measured). Implement one pass: walk the coordinates keeping cumulative haversine distance and emit an interpolated point every 1 km (about 30 lines, pure, unit-tested). Optionally test the previous country's polygon first and only fall back to the full index when it fails.
- 50m is coarse (borders generalized by hundreds of meters; narrow country slivers can disappear). The SPEC's "transit if >= 2 km" threshold absorbs this, but ferry/tunnel segments (Channel, Oresund) will show as "no polygon" or short slivers. Treat those as ferry/sea, per the SPEC. Use 10m only if a seeded order mis-classifies.
- Store the GeoJSON in `data/borders/` and load once in a module singleton. Reading with `fs` is fine on Render (not serverless; do not use `output: 'standalone'`).
| Item | Value |
|---|---|
| Free "Standard" plan | **Directions 2,000/day, 40/min; Geocoding 1,000/day, 100/min**. Commercial use is not allowed on the collaborative plan; this is a student prototype so Standard is fine. |
| Max route distance, driving profiles | 6,000 km (restrictions page lists "Driving profiles"; `driving-hgv` is a driving profile) |
| Endpoint | `POST https://api.openrouteservice.org/v2/directions/driving-hgv/geojson`, header `Authorization: <key>` (no `Bearer`). Coordinates are `[lon, lat]`. |
| Ferry detection | Request `extra_info: ["waycategory"]`. Values are bit flags: 1 highway, 2 tollways, 4 steps, **8 ferry** (`route=ferry` **and** `route=shuttle_train`), 16 ford. So test `(v & 8) !== 0`, not `=== 8`. `shuttle_train` also flags Eurotunnel: Rotterdam->Leeds may be a "ferry" flag via Calais. That is correct for the `FERRY` flag but the SPEC's order 100003 expectation ("ferry") should be treated as "ferry or shuttle". |
| HGV routing | `driving-hgv` can take `options.profile_params.restrictions` (height, weight, axleload) and `avoid_features` (`ferries`, `tollways`). Leave defaults for the demo. |
| Geocoding | `GET /geocode/search/structured?address=&postalcode=&locality=&country=&size=1` (Pelias). Check `confidence`; low-confidence results must degrade to `countries_only`, not fail. |
| Caching | The SPEC's `GeoCache` (normalized address) and 7-day route cache keep the 10 seeded orders far below quota. Cache the result in DB including `null` results. Add a per-minute client-side limiter (<= 30/min) to avoid 429 during e2e. |
| Failure mode | ORS down, 429, or key missing: return `routeQuality: "countries_only"` from `takingOver.countryIso2` / `delivery.countryIso2` and keep the rule engine working. Unit tests must never call ORS (store 3 GeoJSON routes as fixtures, per SPEC §20). |
| Geometry size | A 1,500 km HGV route is about 10-30k vertices; do not store it raw in `routeCheck` JSON. Store the simplified (~200 pt) polyline, plus per-country km. |
## Windows dev environment (platform: Windows 11 Home)
- **Repo path is a real hazard.** The project folder is `C:\Users\morit\Studium\Master\Transport Innovation, Digitalisation and Entrepreneurship\CMR-Project`: spaces, a comma, and roughly 100 characters before `node_modules\.pnpm\...`. pnpm's virtual store paths regularly push total length past Windows' 260-character limit. Mitigations, in order: (1) work in a short path such as `C:\dev\cmr-flow` (recommended), (2) enable `LongPathsEnabled` in the registry plus `git config core.longpaths true`. Some Node tooling still mishandles commas/spaces in paths (shell-quoting in npm scripts), so avoid relying on it. (MEDIUM; standard Windows behavior, not verified on this machine.)
- **Docker Desktop with the WSL2 backend** works on Windows 11 Home. Compose: `postgres:17`, named volume, healthcheck `pg_isready`, and map host port **5433** if a local Postgres service already holds 5432 (update `DATABASE_URL`). `pnpm db:up` = `docker compose up -d --wait postgres`. A second DB `cmr_test` via an init script for integration tests.
- **Line endings:** commit `.gitattributes` with `* text=auto eol=lf` and `*.{sh,sql,yml,yaml,json,ts,tsx} text eol=lf`. Prevents CRLF in Prisma migration SQL (checksum differences between Windows dev and Linux Render), shell scripts failing in containers, and Prettier churn.
- **Node/pnpm:** install Node 24 (nvm-windows or fnm), `corepack enable`, set `"packageManager": "pnpm@12.x"`. Scripts must be cross-platform: no `FOO=bar cmd` syntax (use `cross-env` or `tsx` scripts that read `.env`), no `rm -rf`/`cp` (use Node scripts). The Bash tool in this environment is Git Bash, but the user's shell is PowerShell.
- **Playwright browsers:** `pnpm exec playwright install chromium webkit`. WebKit on Windows is a Playwright build, good enough for layout/IndexedDB checks, but real iOS Safari must still be tested on a physical device (camera `capture`, 16 MP canvas cap, storage eviction).
- **Phone testing:** the camera and service worker need HTTPS except on `localhost`. To test on a real phone against the dev machine use a tunnel (Cloudflare Tunnel or `ngrok`) or the Render deployment. Plain `http://192.168.x.x:3000` will not offer camera/SW/PWA install. Set `allowedDevOrigins` in `next.config.ts` for the tunnel host.
- **Windows Defender** can slow `node_modules`/`.next` I/O noticeably; exclude the project folder if `pnpm install` or `next dev` is slow.
## Next.js 16 integration gotchas that affect this app
- **`proxy.ts` buffers request bodies.** If you add a `proxy.ts` whose matcher covers `/api/internal/captures`, Next clones and buffers the body up to **10 MB (default)** and silently truncates beyond that (4 pages x 10 MB allowed by NFR-06). Exclude upload routes from the matcher or raise `proxyClientMaxBodySize`. Better: do not use `proxy.ts` at all for auth. Check sessions inside `(office)/layout.tsx` and route handlers (defense in depth; Next advises against relying on proxy-only auth).
- Route handlers read `await request.formData()` fine for 4 x ~1 MB images. Enforce limits yourself (count, size, magic bytes) before reading into memory, using `Content-Length` and a streamed size check.
- Params and `cookies()`/`headers()` are Promises in Next 16 (`const { token } = await params`).
- Security headers/CSP: set via `headers()` in `next.config.ts`. Nonce-based CSP forces dynamic rendering; for the prototype use `script-src 'self' 'unsafe-inline'` (Next inline bootstrap) and tighten later. Allow `img-src 'self' data: blob: https://*.tile.openstreetmap.org`.
- Long extraction does not happen in a request: the capture route returns `{publicId, statusUrl}` immediately; the client polls (FR-B-16).
## Installation
# Core
# Dev
## Alternatives Considered
| Recommended | Alternative | When to use the alternative |
|---|---|---|
| `anthropic/claude-sonnet-5` + forced tool | `anthropic/claude-sonnet-5.5` + `tool_choice:auto` + zod validate/retry | If the eval shows 5.5 is materially more accurate on handwriting. Accept slower (adaptive thinking) and retry logic. |
| Plain `fetch` OpenRouter wrapper | `openai` 7.47.0 with `baseURL` | Team wants SDK types/streaming helpers. Set `maxRetries:0`, cast the `provider` field. |
| Plain `fetch` OpenRouter wrapper | `@openrouter/sdk` 1.5.33 / `@openrouter/ai-sdk-provider` 3.1.0 (Vercel AI SDK) | Not verified in this research; adds an abstraction over a call we need to control byte-for-byte. |
| `@serwist/turbopack` | `@serwist/next` with `next build --webpack` | If the Turbopack package misbehaves; webpack path is the older, better-documented route. |
| `@asteasolutions/zod-to-openapi` 9.1.0 | `zod-openapi` 6.0.2 | Prefer less ceremony; both emit OpenAPI 3.1 from zod 4. |
| `@scalar/api-reference-react` | Swagger UI / Redoc | Only if reviewers insist; heavier, no CSP benefit. |
| Hand-written canvas preprocessing | `browser-image-compression` 2.0.2 | Only if the hand-written version has an iOS-specific bug you cannot fix quickly. |
| TypeScript 5.9.3 | TypeScript 6.0.3 | After M0 if you want to be current; typescript-eslint 8.72.1 supports `<6.1.0`. Avoid 7.x until typescript-eslint supports it. |
| scrypt + jose | `better-auth` / Auth.js | Never for env-defined prototype users. |
| Playwright HTML -> JPEG for fixtures (see below) | `@napi-rs/canvas` | If you want fixture generation without a browser. |
| Resend (HTTPS) | Nodemailer SMTP | When on a paid Render plan with a real SMTP relay. |
## What NOT to Use
| Avoid | Why | Use instead |
|---|---|---|
| `EXTRACTION_MODEL=anthropic/claude-sonnet-5-5` (hyphenated) | Not a valid OpenRouter slug; request would 400/404. | `anthropic/claude-sonnet-5` or `anthropic/claude-sonnet-5.5` (dot) |
| Forced `tool_choice` with Sonnet 5.5 / Opus 5.5 / (via OpenRouter) Haiku 5.5 | HTTP 400 (documented). | Sonnet 5 forced; or `auto` + validate/retry |
| `strict: true` tools / `response_format: json_schema` for the full CMR schema | 24 optional / 16 union parameter limits are exceeded by the nullable-wrapped leaves; 400 "Schema is too complex". | Non-strict tool + zod validation + one retry. (Strict is viable only for a small flat sub-schema.) |
| `~anthropic/claude-sonnet-latest` alias | Silently changes model; breaks the eval baseline; the alias coerces reasoning settings. | An explicit slug in env |
| Prisma `8.0.0-rc.*` (what `pnpm add prisma` resolves to today) | Release candidate; mismatched with client 7.10.1. | Pin `prisma@7.10.1` |
| Prisma 7 with the old `prisma-client-js` generator / no adapter / `.env` auto-load assumptions | Prisma 7 requires a driver adapter, `prisma.config.ts`, and manual `dotenv`. Most blog posts are Prisma 5/6. | The "Prisma 7 specifics" section |
| TypeScript 7.x | `typescript-eslint` rejects it (peer `<6.1.0`). | TS 5.9.3 |
| `@serwist/next` under Turbopack | Webpack plugin; Next 16 fails the build when a `webpack` config exists. | `@serwist/turbopack` |
| `next-pwa` / `next-pwa` forks | Abandoned, webpack-only. | Serwist |
| Workbox Background Sync as the iOS retry mechanism | Not supported on iOS Safari. | Page-context IDB queue + `online`/`visibilitychange`/backoff |
| `@turf/turf` umbrella | Large dependency graph for 6 functions. | Modular `@turf/*` 7.4.0 |
| `@turf/along` in a loop over a dense route | O(n) per call; measured 11 s for a 1,460 km route. | Single-pass 1 km interpolator |
| Per-feature bbox for Natural Earth | France includes overseas parts; bbox is global, so the prefilter does nothing. | Per-polygon-part bboxes |
| pdf-lib standard fonts (`StandardFonts.Helvetica`) | WinAnsi only: throws on Poznań, ł, ą, Cyrillic. | `@pdf-lib/fontkit` + embedded Noto Sans |
| `pg_trgm` / `fastest-levenshtein` for order matching | The mock DB has 10 orders; a SQL extension adds migration and Render-permission surface for no gain. | A small pure TS trigram similarity function in `lib/validation/` (unit-tested, deterministic) |
| `heic2any`, `exifr`, OpenCV.js, `tesseract.js` | Not needed (see preprocessing section). | Canvas + Laplacian |
| `sharp` for fixture text rendering with custom fonts | librsvg font loading from files is unreliable on Windows prebuilts. | Render fixtures as HTML with `@font-face` (Caveat, OFL) in Playwright, screenshot to PNG, then `sharp` for rotation/noise/JPEG |
| Redis / BullMQ / external queue | Violates the fixed "pg-boss on same DB" decision and adds a Render service. | pg-boss |
| `output: 'standalone'` | Breaks runtime `fs` reads of `data/*.json`, GeoJSON, fonts unless you configure file tracing. | Default `next start` build on Render |
| Hash input containing DB-generated timestamps | Microsecond vs millisecond mismatch breaks `verifyChain`. | App-generated ISO string, stored verbatim |
| Real DSV logo/brand assets, real CMR scans in fixtures | Spec "explicit don'ts". | Neutral name, generated fixtures |
| Relying on `navigator.onLine` | Reports online on weak signal. | Treat fetch failure as truth |
## Stack Patterns by Variant
- Use forced tool call, `temperature 0`, default `reasoning` off. Lowest latency, simplest code path.
- Use `tool_choice:auto`, `reasoning:{effort:"low"}`, `max_tokens >= 16000`, explicit "call the tool" instruction, retry when `message.tool_calls` is empty. Measure p95 latency against the 60 s budget before accepting.
- Drop `only`, keep `zdr:true` and `data_collection:"deny"`; keep EU ordering through `order`. Document the actual provider served (response `provider` field) in the extraction record and in `docs/PRIVACY.md`.
- Use it with a keep-alive ping and `EXTRACTION_MODE=mock`, never for the acceptance run.
- Thin client shell + IDB for data; no Server Component data fetching on `/s/*` and `/c/*` pages.
## Version Compatibility
| Package A | Compatible with | Notes |
|---|---|---|
| next@16.4.6 | react@19.3.1, Node >=20.9 | Turbopack default; no `next lint`; `proxy.ts` replaces `middleware.ts` |
| @prisma/client@7.10.1 | prisma@7.10.1, @prisma/adapter-pg@7.10.1, TS >=5.4, Node ^20.19/^22.12/>=24 | Do not mix with `prisma@8.0.0-rc.*` |
| pg-boss@12.38.0 | pg@^8.23.1, Node >=22.12, PG >=13 | Fresh schema on first boot of v12 (not an in-place upgrade from <=11) |
| vitest@5.0.5 | Node ^22.12 / ^24 / >=26 | Not Node 20 |
| @asteasolutions/zod-to-openapi@9.1.0, zod-openapi@6.0.2 | zod ^4.0.0 | Both reject zod 3 |
| openai@7.47.0 (if used) | zod ^3.25 or ^4 (optional peer) | |
| react-leaflet@5.0.0 | leaflet ^1.9, react ^19 | |
| @serwist/turbopack@9.5.13 | next >=14, esbuild >=0.25 <1, TS >=5 | Serwist 10+ will require Next >=15 |
| typescript-eslint@8.72.1 | TS >=4.8.4 <6.1.0, eslint ^8.57/^9/^10 | Rules out TS 7 |
| tailwindcss@4.3.3 | @tailwindcss/postcss@4.3.3 | Same version |
| sharp@0.35.5 | Node >=20.9 | Auto-externalized by Next |
| next-intl@4.14.9 | next ^12..^16, react ^19 | No middleware needed in cookie-locale mode |
## Open items needing a decision or a spike
## Sources
- OpenRouter live API `https://openrouter.ai/api/v1/models`, `/models/{slug}/endpoints`, `/endpoints/zdr` (queried 2026-11-02): slugs, `supports_tool_choice`, prices, ZDR endpoint tags. HIGH.
- Anthropic docs, define-tools "Forcing tool use" (https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools): Sonnet 5.5/Opus 5.5 reject forced tool use. HIGH.
- Anthropic docs, structured outputs and strict tool use (https://platform.claude.com/docs/en/build-with-claude/structured-outputs): schema limits (20 strict tools, 24 optional, 16 union). HIGH.
- Anthropic docs, vision (https://platform.claude.com/docs/en/build-with-claude/vision): image count, size, resolution tiers. HIGH.
- OpenRouter docs: Claude 5.5 migration guide (https://openrouter.ai/docs/cookbook/evaluate-and-optimize/model-migrations/claude-5-5), provider routing (https://openrouter.ai/docs/features/provider-routing, https://openrouter.ai/docs/guides/routing/provider-selection), structured outputs (https://openrouter.ai/docs/guides/features/structured-outputs). HIGH/MEDIUM.
- npm registry (`npm view`) for all versions and peer/engine ranges, 2026-11-02. HIGH.
- Prisma 7 docs via Context7 `/websites/prisma_io` (prisma.config.ts, `prisma-client` generator, PrismaPg adapter, Next.js pattern). HIGH.
- pg-boss 12.38.0 shipped type definitions (inspected `dist/index.d.ts`, `dist/types.d.ts`), README (Node >=22.12, PG >=13), Context7 `/websites/deepwiki_timgit_pg-boss`; v12 schema rename from a Supabase PR (secondary). HIGH/MEDIUM.
- Next.js docs via Context7 `/vercel/next.js` (instrumentation, `serverExternalPackages`, proxy rename, `proxyClientMaxBodySize`, `next lint` removal, Turbopack default). HIGH.
- Next.js `server-external-packages.jsonc` on GitHub canary (pg, pino, sharp, @prisma/client in; pg-boss out). HIGH.
- Serwist docs: https://serwist.pages.dev/docs/next/getting-started and /docs/next/turbo. MEDIUM (dev-mode behavior undocumented).
- next-intl docs via Context7 `/amannn/next-intl` (cookie locale without routing). HIGH.
- zod-to-openapi README (https://github.com/asteasolutions/zod-to-openapi), zod-openapi README (https://github.com/samchungy/zod-openapi). HIGH/MEDIUM.
- Scalar Next.js README (https://github.com/scalar/scalar). MEDIUM.
- Render docs: https://render.com/docs/free, https://render.com/docs/blueprint-spec. HIGH.
- OpenRouteService: waycategory values (https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/extra-info/waycategory), quotas/limits via search of openrouteservice.org plans and restrictions pages (official pages 404'd on fetch). MEDIUM.
- Natural Earth data and benchmark: measured locally on 2026-11-02 (file size, ISO_A2_EH, PIP timing, `along` timing). HIGH for the measurements, synthetic routes only.
- iOS Safari Background Sync absence: firt.dev iOS PWA compatibility notes, MDN, WebKit bug 201866; 7-day storage eviction is from general WebKit ITP knowledge and was not re-verified in this session. MEDIUM/LOW.
<!-- GSD:stack-end -->

<!-- GSD:conventions-start source:CONVENTIONS.md -->
## Conventions

Conventions not yet established. Will populate as patterns emerge during development.
<!-- GSD:conventions-end -->

<!-- GSD:architecture-start source:ARCHITECTURE.md -->
## Architecture

Architecture not yet mapped. Follow existing patterns found in the codebase.
<!-- GSD:architecture-end -->

<!-- GSD:skills-start source:skills/ -->
## Project Skills

No project skills found. Add skills to any of: `.claude/skills/`, `.agents/skills/`, `.cursor/skills/`, `.github/skills/`, or `.codex/skills/` with a `SKILL.md` index file.
<!-- GSD:skills-end -->

<!-- GSD:workflow-start source:GSD defaults -->
## GSD Workflow Enforcement

Before using Edit, Write, or other file-changing tools, start work through a GSD command so planning artifacts and execution context stay in sync.

Use these entry points:
- `/gsd-quick` for small fixes, doc updates, and ad-hoc tasks
- `/gsd-debug` for investigation and bug fixing
- `/gsd-execute-phase` for planned phase work

Do not make direct repo edits outside a GSD workflow unless the user explicitly asks to bypass it.
<!-- GSD:workflow-end -->

<!-- GSD:profile-start -->
## Developer Profile

> Profile not yet configured. Run `/gsd-profile-user` to generate your developer profile.
> This section is managed by `generate-claude-profile` -- do not edit manually.
<!-- GSD:profile-end -->
