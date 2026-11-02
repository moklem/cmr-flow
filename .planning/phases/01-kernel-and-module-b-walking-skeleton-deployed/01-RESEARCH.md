# Phase 1: Kernel and Module B walking skeleton (deployed) - Research

**Researched:** 2026-11-02
**Domain:** Next.js 16 monolith with a hash-chained mutation kernel on Postgres, vision-AI capture pipeline (mock mode), mobile capture PWA, minimal back office, Render Free deploy
**Confidence:** MEDIUM-HIGH (stack and architecture were researched earlier and are in `CLAUDE.md` and `.planning/research/*`; this pass verified the new Render Free facts, pg-boss adapter, OpenRouter free-model facts and the local machine state live. Nothing in this phase has been executed yet, so the spikes in section "Spikes" are what turns MEDIUM into HIGH.)

> Scope note: `CLAUDE.md` already holds the stack research (STOP-SHIP findings, version pins, Prisma 7 / pg-boss 12 / Next 16 gotchas, Windows notes). This file does not repeat it. It adds: what is new or contradicted, how to decompose and order the phase, what needs a spike, the test strategy, and the per-requirement support the planner needs.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Extraction model and tool choice (D1, D2, D7)**
- **D-01:** The user will use a **free OpenRouter model** (prototype). Phase 1 stays in `EXTRACTION_MODE=mock`; the live client is built capability-driven (`EXTRACTION_TOOL_CHOICE=forced|auto`) with a boot-time check against `/models/{slug}/endpoints` that rejects slugs without image input. The user picks and pastes a `:free` vision slug into env at Phase 4 when the key exists; Claude does not hard-code one.
- **D-02:** Because free models rarely support forced tool calls, `.env.example` defaults to `EXTRACTION_TOOL_CHOICE=auto` (instruct, zod-validate, one retry). Slugs use OpenRouter dotted versions; never the `~...-latest` alias. Non-strict tool schema from `z.toJSONSchema()` (flat wire schema mapped to SPEC §8).
- **D-03:** Document in `docs/PRIVACY.md` / `.env.example` that free OpenRouter endpoints may log prompts and are rate-limited (about 20 req/min, about 50/day without credit); only invented fixtures may be sent to them.
- **D-04:** On a tool call that fails zod validation: **salvage valid fields**, null the rest. Salvaged records get flag `EXTRACTION_PARTIAL`, confidence capped (<= 0.5), and are **never auto-approved**. A completely unusable output (after one retry) becomes `EXTRACTION_FAILED` (block).
- **D-05:** Mock mode picks the fixture response by a **filename / scenario header** (test hook). It is read **only when `EXTRACTION_MODE=mock`**; ignored in live mode. An unknown scenario returns a generic needs-review sample. The hosted demo runs mock via env; there is no scenario picker UI in the capture flow.

**Hosting, cost and dev setup (D4, D13)**
- **D-06:** Deploy to **Render Free web service + free Postgres with a keep-alive ping** (user decision, matches SPEC §24.3). Mitigate the known risks in code: web service sleeps after 15 min (worker stops, so the stuck-`PROCESSING` sweeper must re-enqueue), free Postgres expires after 30 days (recreate before the demo; demo reset script), SMTP is blocked.
- **D-07:** Email goes through a `Mailer` interface: **Resend over HTTPS** in production with a **log-to-console fallback** locally. Real sending is only needed from Phase 3.
- **D-08:** Stay in the current long repo path and **enable Windows long paths** (`LongPathsEnabled` + `git config core.longpaths true`) before `pnpm install`. Add `.gitattributes` with `eol=lf`. Use cross-platform scripts (no `FOO=bar cmd`, no `rm -rf`). If a tooling failure traces back to the path, that is the cue to move to a short path.
- **D-09:** Deploy **once the capture-to-review path works**, near the end of Phase 1 (render.yaml, `prisma migrate deploy` as preDeploy, seed, demo reset, keep-alive), in mock mode. Local Docker Postgres (host port 5433 if 5432 is taken) until then.

**Integrity: originals, audit, PII (D3, D5, D10)**
- **D-10:** Originals are the **exact bytes received**, sha256 computed on receipt, stored untouched in `bytea` behind `Storage`. The server only validates (magic bytes, size, `sharp` metadata). Rotated/normalised/model-input copies are separate derived `FileRef`s.
- **D-11:** The immutable chain holds a **pseudonymous `actorRef` + role only**; readable name and `deviceId` live in a mutable `ActorProfile` table that can be redacted. The verify page resolves the name by lookup.
- **D-12:** Wording is **"tamper-evident"** with a published head hash. No external anchoring in Phase 1. Verify page text: "Integrity check passed: this record has not changed since it was received". All status strings come from one `legalLabels` module with a forbidden-phrase test.
- **D-13:** `mutate()` serialises writers with **`SELECT ... FOR UPDATE` on the `CmrRecord` row** (not on the last event); app-generated millisecond ISO `at` stored verbatim and hashed; one canonical (RFC 8785) hash object; plain JSON only in `payload`. Backed by the 20-way concurrency test and the DB round-trip hash test.

**Auto-approval and confirm UX**
- **D-14:** Auto-approval (when `AUTO_APPROVE=true`) requires an **exact `dsvOrderRef` match** plus validators, order comparison and box-24 evidence. A scored-only MATCHED (no printed ref) **never** auto-approves; model confidence alone never approves; `POD_SIGNATURE_DISPUTED` never auto-approves.
- **D-15:** The confirm screen shows the **full page, zoomable**, with the explicit box-24 acknowledgement next to it. **No box-24 crop / bbox** in Phase 1.
- **D-16:** **No sampling of auto-approved records into review in Phase 1** (keeps the demo path simple; add later).
- **D-17:** Mock fixture scenarios required for demo and tests: (a) clean signed POD with exact order ref -> auto-approved; (b) POD with reservations / `DATA_MISMATCH` -> needs review with amber fields; (c) unsigned box 24 (`POD_INCOMPLETE` blocking hint) and a non-CMR photo (`NOT_A_CMR`); (d) duplicate (sha256 / order + moment) and unmatched order (`ORDER_UNMATCHED`).

### Claude's Discretion
- Exact file/module layout, queue job names beyond those in FND-04, and the scenario-header name/format for mock mode.
- D6 (Prisma pin 7.10.1), D8 (data-model additions), D9 (webhook retry schedule), D11 (office-only CMR creation) and D12 (minor tech picks) were not discussed; follow the research SUMMARY and SPEC §24 defaults.
- Back-office layout details, seed user names, i18n scope in Phase 1 (EN and DE keys at minimum; all strings via next-intl).

### Deferred Ideas (OUT OF SCOPE)
- Box-24 crop via model-returned bbox (cropped acknowledgement on the confirm screen)
- Sampling about 10% of auto-approved records into review
- External anchoring of the audit head hash
- Scenario picker UI for demo day in the capture flow
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| FND-01 | Repo scaffold, all pnpm commands | Wave 0. pnpm 12 `allowBuilds` in `pnpm-workspace.yaml` is mandatory or install fails (strictDepBuilds=true). Vitest 5 two projects (unit / integration). No `src/` dir. |
| FND-02 | Single `mutate()` kernel | Wave 2. Parent-row `FOR UPDATE`, `createCmr` + `mutate` both in `lib/cmr/service.ts`, `fromPrisma(tx)` for jobs, tx options `maxWait`/`timeout` raised, repo-grep guard test. |
| FND-03 | `Storage` + Postgres bytea, exact bytes + sha256 | Wave 2. `Blob` also gets immutability triggers; put inside the capture tx. No server-derived copies needed in Phase 1. |
| FND-04 | pg-boss via `instrumentation.ts`, queues, sweeper | Wave 0 spike + Wave 2/3. With `fromPrisma(tx)` the record+job gap disappears; sweeper is a safety net and the wake-from-sleep recovery. |
| FND-05 | Data files + Natural Earth | Wave 1. Natural Earth 50m file is 3.08 MB, reachable at raw.githubusercontent (HTTP 200 verified). Only files + zod loaders in Phase 1; no consumer until Phase 2. |
| FND-06 | Seed 10 orders, API key, users | Wave 1b. Seed must be idempotent upsert (no TRUNCATE; triggers). Needs full party/goods/plate data invented by the planner (SPEC §19 gives only routes). |
| FND-07 | Fixture generator + `eval:extract` | Wave 3. Playwright-HTML to PNG then `sharp`; Phase 1 needs the minimum scenario set from D-17 plus a blurred variant. |
| FND-08 | Render deploy, keep-alive, reset | Wave 5. **No `preDeployCommand` on Free** (verified); run `prisma migrate deploy` in the start command. External pinger needed. |
| FND-09 | `ExtractionClient`, mock + live | Wave 1/3. Mock returns an OpenRouter-shaped chat completion so the real parser runs in both modes. Boot check shape verified live. |
| FR-T-01 | Canonical JSON + dataHash | Wave 1. `canonicalize` 5.1.0 (needs Node >= 22). |
| FR-T-02 | `appendEvent` with lock, 20-way test | Wave 1 (pure hash) + Wave 2 (DB). Pool must be larger than 20 in the test; raise Prisma tx `maxWait`. |
| FR-T-03 | `verifyChain` | Wave 1 (pure) + loader in Wave 2. Rechecks events, version dataHash, file sha256. |
| FR-T-04 | `/v/{token}` verify page | Wave 4. Read-only token (separate from `statusToken`). `legalLabels`. |
| FR-T-05 | DB triggers | Wave 1b. Hand-edited migration SQL; BEFORE UPDATE/DELETE row + BEFORE TRUNCATE statement triggers; add `Blob`. |
| FR-T-06 | `tamper-demo.ts` | Wave 4. `ALTER TABLE ... DISABLE TRIGGER USER` in try/finally; needs table owner. |
| FR-B-01 | `/s/{captureToken}` | Wave 4. Thin client shell (token read client-side) so Phase 4 service worker caching needs no rework. |
| FR-B-02 | Language, name, deviceId | Wave 4. next-intl cookie locale, no URL prefix. `crypto.randomUUID` needs a secure context; add a fallback. |
| FR-B-03 | Capture moment buttons | Wave 4. |
| FR-B-04 | `<input capture>` | Wave 4. |
| FR-B-05 | 1-4 pages, reorder, delete | Wave 4. |
| FR-B-06 | Client quality check | Wave 4. Pure `laplacianVariance` + luminance; thresholds are constants in one file (calibrate in Phase 4). |
| FR-B-07 | Client preprocessing | Wave 4. `createImageBitmap` + canvas, two-pass downscale, preserve original `File.name` for mock hook. |
| FR-B-08 | Offline queue IndexedDB | Wave 4. Page-context queue with `idb`; ArrayBuffer storage; exactly-once via `captureKey`. Playwright recipe for a lost response in "Code Examples". |
| FR-B-09 | `POST /api/internal/captures` | Wave 2/3. `INSERT ... ON CONFLICT (captureKey)`; 201 vs 200; per-page sha256 check; limits (4 pages, 10 MB, magic bytes). |
| FR-B-10 | Extraction worker | Wave 3. Handler holds no DB transaction during the model call; `job.signal` aborts fetch. |
| FR-B-11 | Raw output, usage, latency; v1 + `extracted` | Wave 3. |
| FR-B-13 | Field validation rules | Wave 1. Pure, `now` injected. |
| FR-B-14 | Order matching | Wave 1. Pure TS trigram scorer; exact ref first. |
| FR-B-15 | Order comparison | Wave 1. Pure. |
| FR-B-16 | Status polling | Wave 3/4. Poll by `statusToken`, not `publicId`. |
| FR-B-17 | Confirm screen, version 2 | Wave 4. One `FIELD_REGISTRY` drives confirm screen, detail page, diffs. |
| FR-B-18 | Done screen, receipt + verify QR | Wave 4. QR encodes the **view** token URL, never the status token. |
| FR-B-19 | Blocking POD hint | Wave 1 (evaluate) + Wave 4 (UI). Store the user's assertion in version data so flags stay derived. |
| FR-B-20 | Auto-approval, webhook rows | Wave 1 (pure `evaluate`) + Wave 3. Kernel writes `WebhookDelivery` rows; no dispatcher until Phase 2. |
| FR-O-01 | Office login | Wave 4. `jose` cookie + scrypt; users seeded into a table from env. |
| FR-O-02 | Inbox | Wave 4. Uses projection columns. |
| FR-O-03 | Detail page | Wave 4. Phase 1 tabs: Flags, Versions, Audit (Route check tab is Phase 2). |
| FR-X-03 | `documentType` / `NOT_A_CMR` | Wave 1 (wire schema + evaluate). |
| FR-X-04 | Duplicate detection | Wave 1/3. Ignore REJECTED records; only the later record is flagged; `DUPLICATE_SUSPECTED` must be `warn` to reach review. |
| FR-X-06 | Driver status page rejection reason + re-scan | Wave 4. |
</phase_requirements>

## Summary

Phase 1 is large (40 requirements) but its critical path is short and known: **pure domain (schema, canonical JSON, hash chain, validation, evaluate) -> Prisma schema with hand-written triggers -> `mutate()` kernel with real-DB integration tests -> capture endpoint + pg-boss extraction (mock) -> field UI, office UI and verify page in parallel -> Render deploy**. The earlier research and `CLAUDE.md` already settle the stack and the kernel design. This pass found six things that change the plan:

1. **Render Free has no `preDeployCommand`** (verified in Render docs). CONTEXT D-09 says "`prisma migrate deploy` as preDeploy". On Free the migration must run in `startCommand` (or `buildCommand`). The Free web service is also only 0.1 CPU / 512 MB and Free Postgres is 256 MB RAM / 1 GB / 100 connections.
2. **The local machine is not ready for the pins**: Node is 22.17.0 (pins say 24, every pinned package accepts >= 22.12), `pnpm` is not installed, the Docker daemon is not running (Docker Desktop is installed), and `LongPathsEnabled` is `0` (needs admin). Wave 0 must start with a short human checklist.
3. **`pnpm` 12 blocks dependency build scripts by default** (`strictDepBuilds: true`, config key `allowBuilds` in `pnpm-workspace.yaml`). `pnpm install` will fail on `sharp`, `esbuild`, `prisma`/`@prisma/engines` until approved.
4. **Service worker / Serwist is not needed in Phase 1** (NFR-03 is mapped to Phase 4). The Phase 1 offline requirement (FR-B-08) is a page-context IndexedDB queue. Ship only a manifest. Do keep `/s/*` as a thin client shell so Phase 4 is not a rewrite.
5. **With `fromPrisma(tx)` the "record inserted but job lost" gap no longer exists**, so the sweeper in FND-04 is a safety net (expired/killed jobs, wake-from-sleep), not the primary mechanism.
6. **Mock mode has a time-bomb**: field validators check dates against "now" (-120 to +7 days). Static `*.expected.json` dates will start failing in 4 months and the Serbia/seed dates are fixed. All pure validators must take an injected `now`, and mock fixtures should use relative date tokens.

**Primary recommendation:** Build the thinnest vertical slice first (upload one image with curl -> `createCmr` through the kernel -> mock extraction -> row in inbox -> `/v/{token}` shows chain OK), then widen. Keep the pure kernel and the real-DB tests ahead of any UI. Run two time-boxed spikes in Wave 0 (Next 16 + Turbopack + Prisma 7 adapter + pg-boss 12 in `instrumentation.ts`, built and started with `next build && next start`; and a long-path `pnpm install`/build on this machine). Treat an early smoke deploy of the scaffold (after the kernel integration tests pass) as a de-risking step that does not replace the D-09 final deploy.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Photo capture, EXIF fix, resize, quality check | Browser / Client | — | Must work offline and before upload; server stores bytes verbatim (D-10) |
| Offline queue and retry | Browser / Client | API (idempotency via `captureKey`) | iOS has no Background Sync; queue lives in page context (IndexedDB) |
| Locale, name, deviceId | Browser / Client | Frontend Server (cookie read in `i18n/request.ts`) | localStorage + cookie; no login |
| Upload validation, hashing, storage | API / Backend | Database / Storage | Magic bytes, size, sha256, idempotent insert, bytea |
| Extraction (model call) | API / Backend (pg-boss worker, same process) | External (OpenRouter) | Slow impure step outside any DB transaction |
| Validation, matching, evaluate (flags, auto-approve) | API / Backend (pure domain) | — | Pure functions; same code in worker, edit, confirm |
| Audit chain, versions, state machine | API / Backend (`mutate()` kernel) | Database (triggers) | Single writer; DB triggers are the second layer |
| Immutability enforcement | Database / Storage | — | `BEFORE UPDATE/DELETE` + `BEFORE TRUNCATE` triggers |
| Inbox, detail, approve/reject, edit | Frontend Server (RSC pages) | API (route handlers call kernel) | Reads via read-only queries; every write through `mutate()` |
| Auth (office) | API / Backend (DAL `requireRole`) | Frontend Server | Check in every handler and page, not in `proxy.ts` |
| Verify page `/v/{token}` | Frontend Server (SSR) | API (`verifyChain` loader) | Public, read-only capability token |
| Status polling and confirm | Browser / Client | API (`statusToken`) | Poll every 2 s; confirm = `mutate()` |
| Keep-alive | External (pinger) | API (`/api/health`) | A sleeping Free instance cannot ping itself |

## Standard Stack

All versions and pins are from `CLAUDE.md` (verified on the npm registry 2026-11-02) and were re-checked this session where marked. Do not re-derive.

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| next | 16.4.4 | App Router, route handlers, `instrumentation.ts` | Fixed decision. `engines: node >=20.9` [VERIFIED: npm registry] |
| react / react-dom | 19.3.1 | UI | [VERIFIED: npm registry] |
| typescript | ~5.9.3 | Language | npm `latest` is 7.0.2 (typescript-eslint rejects it) [VERIFIED: npm registry] |
| tailwindcss + @tailwindcss/postcss | 4.3.3 | Styling | CSS-first config |
| zod | 4.6.7 | Schemas, `z.toJSONSchema()` for the tool | single source |
| prisma / @prisma/client / @prisma/adapter-pg | **7.10.1 exact** | ORM | npm `latest` of `prisma` is `8.0.0-rc.29` [VERIFIED: npm registry]; pin exactly |
| pg | 8.23.1 | Driver (adapter and pg-boss) | |
| pg-boss | 12.38.0 | Queue; `fromPrisma(tx)` | `engines node >=22.12.0` [VERIFIED: npm registry]; adapter documented [CITED: pgboss.io/api/adapters] |
| canonicalize | 5.1.0 | RFC 8785 | `engines node >=22` [VERIFIED: npm registry] |
| jose | 6.2.15 | Office session cookie | |
| next-intl | 4.14.9 | i18n, cookie locale, no routing | |
| idb | 8.0.4 | IndexedDB queue | |
| sharp | 0.35.5 | Server image metadata only (Phase 1) | |
| qrcode (+ @types/qrcode) | 1.5.4 | Verify QR on done screen | |
| pino (+ pino-pretty dev) | 10.4.0 / 13.2.0 | Logs | |
| dotenv | 18.0.9 | `prisma.config.ts` env loading | Prisma 7 does not auto-load `.env` |

### Supporting
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| vitest + @vitest/coverage-v8 | 5.0.5 | Unit and integration | `engines ^22.12 or ^24 or >=26` [VERIFIED: npm registry] |
| @playwright/test | 1.64.1 | e2e (Pixel 7 Chromium in Phase 1) | WebKit optional until Phase 4 |
| eslint 10.14.0 + eslint-config-next 16.4.4 + typescript-eslint 8.72.1 | | Lint, `no-restricted-imports` layering | Next 16 has no `next lint` |
| prettier | 3.9.10 | Format | |
| tsx | 4.23.15 | seed, tamper-demo, fixtures, eval, reset | **Put in `dependencies`** (Render start command runs the seed) |
| cross-env | latest | Cross-platform env in scripts | Only where a node launcher script is not enough |
| @types/node ^24, @types/react, @types/pg | | | |

Not needed in Phase 1 (do not install yet): serwist, signature_pad, pdf-lib, @pdf-lib/fontkit, @turf/*, leaflet, resend, rate-limiter-flexible, zod-to-openapi, Scalar, nodemailer, exifr, heic2any.

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `fromPrisma(tx)` job insert | separate `boss.send` after commit + sweeper | Re-opens the lost-job gap; only use if the spike shows `fromPrisma` misbehaves on Prisma 7.10.1 |
| Env-parsed users compared at login | `OfficeUser` table seeded from env | Table matches "password hashes created at seed time" and keeps plaintext out of memory paths; recommended |
| Node 24 on Render | Node 22 on Render | Local machine is 22.17.0; same major locally and on Render avoids "works on my machine". See Open Question 1 |

**Installation (after approving builds in `pnpm-workspace.yaml`):**
```bash
pnpm add next@16.4.4 react@19.3.1 react-dom@19.3.1 zod@4.6.7 @prisma/client@7.10.1 @prisma/adapter-pg@7.10.1 prisma@7.10.1 pg@8.23.1 pg-boss@12.38.0 dotenv@18.0.9 canonicalize@5.1.0 jose@6.2.15 next-intl@4.14.9 idb@8.0.4 sharp@0.35.5 qrcode@1.5.4 pino@10.4.0 tsx@4.23.15
pnpm add -D typescript@~5.9.3 tailwindcss@4.3.3 @tailwindcss/postcss@4.3.3 vitest@5.0.5 @vitest/coverage-v8@5.0.5 @playwright/test@1.64.1 eslint@10.14.0 eslint-config-next@16.4.4 typescript-eslint@8.72.1 prettier@3.9.10 pino-pretty@13.2.0 @types/node@^24 @types/react @types/pg @types/qrcode@1.5.6 cross-env
```
`pnpm-workspace.yaml` must carry `allowBuilds:` entries (`sharp`, `esbuild`, `prisma`, `@prisma/engines`, `@prisma/client` as prompted) [CITED: pnpm.io/settings/build]. pnpm adds placeholders on first install; set each to `true`/`false` deliberately.

## Package Legitimacy Audit

slopcheck could not be installed in this session (the `pip install` was blocked by the permission system, so it was not worked around). Per protocol, packages are therefore **not** tagged `[VERIFIED]` by slopcheck. All recommended packages are mainstream, were named in `CLAUDE.md` STACK research that used official docs / Context7, and were re-checked against the npm registry this session (version, repository, no `postinstall`/`install` script, weekly downloads).

| Package | Registry | Downloads (last week) | Source Repo | postinstall | slopcheck | Disposition |
|---------|----------|-----------------------|-------------|-------------|-----------|-------------|
| next 16.4.4 | npm | 89.6M | vercel/next.js | none | not run | Approved (mainstream) |
| react / react-dom 19.3.1 | npm | 242M / 227M | react/react | none | not run | Approved |
| typescript | npm | 401M | microsoft/TypeScript | none | not run | Approved (pin ~5.9.3) |
| tailwindcss, @tailwindcss/postcss 4.3.3 | npm | 166M / 59M | tailwindlabs/tailwindcss | none | not run | Approved |
| zod 4.6.7 | npm | 442M | colinhacks/zod | none | not run | Approved |
| prisma (pin 7.10.1) | npm | 25.1M | prisma | none | not run | Approved, pin exactly (latest tag is an RC) |
| @prisma/client, @prisma/adapter-pg 7.10.1 | npm | 23.9M / 9.4M | prisma/orm | none | not run | Approved |
| pg 8.23.1 | npm | 90.9M | brianc/node-postgres | none | not run | Approved |
| pg-boss 12.38.0 | npm | 4.2M | timgit/pg-boss | none | not run | Approved |
| dotenv 18.0.9 | npm | 256M | motdotla/dotenv | none | not run | Approved |
| next-intl 4.14.9 | npm | 9.3M | amannn/next-intl | none | not run | Approved |
| canonicalize 5.1.0 | npm | 6.9M | erdtman/canonicalize | none | not run | Approved |
| jose 6.2.15 | npm | 216M | panva/jose | none | not run | Approved |
| idb 8.0.4 | npm | 35.2M | jakearchibald/idb | none | not run | Approved |
| sharp 0.35.5 | npm | 154.8M | lovell/sharp | none (prebuilt binaries) | not run | Approved |
| qrcode 1.5.4, @types/qrcode 1.5.6 | npm | 39.2M / 23.8M | soldair/node-qrcode, DefinitelyTyped | none | not run | Approved |
| pino, pino-pretty, vitest, @playwright/test, eslint, eslint-config-next, typescript-eslint, prettier, tsx, cross-env, @types/node, @types/react, @types/pg | npm | 76M, 35M, 170M, 105M, 200M, 46.5M, 111M, 179M, 132M, 34.8M, 605M, 217M, 92M | pinojs, vitest-dev, microsoft/playwright, eslint, vercel/next.js, typescript-eslint, prettier, privatenumber/tsx, kentcdodds, DefinitelyTyped | none | not run | Approved |

**Packages removed due to slopcheck [SLOP] verdict:** none (slopcheck not run).
**Packages flagged as suspicious [SUS]:** none observed.

**Planner action:** instead of a `checkpoint:human-verify` per package, add one checkpoint at the end of the scaffold task: a human reviews the final `pnpm-lock.yaml` diff / `pnpm list --depth 0` against this table and the `allowBuilds` list before anything else is built. Any package added later that is not in this table gets its own `npm view` check.

## Architecture Patterns

### System Architecture Diagram

```
 PHONE (no login)                                            OFFICE (desktop, cookie)
 /s/{captureToken} thin client shell                         /login -> /inbox -> /cmr/{id}
   quality check -> canvas preprocess -> IndexedDB(QUEUED)     |  approve/reject/edit
   drain(): online | visibilitychange | open | backoff         |
        |  multipart POST, captureKey=UUID, per-page sha256    |
========|======================================================|=============================
        v                                                      v
 DELIVERY (route handlers, RSC pages)  defineRoute() = zod parse + auth(DAL) + error shape
        |                                                      |
        v                                                      v
 captureService --validate(magic bytes,size,sharp.metadata)--> cmr/service.ts  (WRITE KERNEL)
        |   one tx: createCmr -> Blob+FileRef(sha256) -> event 'captured' -> ShareLink(VIEW)     ^
        |           -> boss.send('extract', {db: fromPrisma(tx)})                                |
        v                                                                                        |
 PostgreSQL: public.* (Prisma)  |  pgboss.* (pg-boss)  |  triggers reject UPDATE/DELETE/TRUNCATE |
        ^                                                                                        |
        | pg-boss 'extract' worker (same Node process, started in instrumentation.ts)            |
        |   1 load pages (Storage)  2 ExtractionClient.extract()  <-- ONLY slow/impure step,     |
        |     no DB tx open, job.signal aborts fetch                                             |
        |   3 persist raw output  4 PURE: parseLenient -> mapWire -> validators -> match ->      |
        |     compare -> evaluate() = {flags, decision}  5 mutate(): v1 'extracted' + events +   |
        |     projection + webhook rows (no dispatcher yet) -> APPROVED | NEEDS_REVIEW ---------+
        |
 ExtractionClient = Mock (fixtures, OpenRouter-shaped chat completion) | OpenRouter (fetch)
 phone polls GET /api/internal/captures/{statusToken} every 2 s -> confirm screen -> POST confirm
        -> mutate(): v2 'user_confirmed' -> evaluate() again
 /v/{viewToken}: loader reads events+versions+files(+bytes) -> pure verifyChain() -> label from legalLabels
 external pinger (UptimeRobot / cron) -> GET /api/health every <= 10 min keeps the Free instance awake
```

### Recommended Project Structure
```
instrumentation.ts                  # nodejs-only, dynamic import of lib/jobs/start
app/(field)/s/[token]/              # scan flow (client shell)
app/(field)/status/[token]/         # driver status page (statusToken): reason + re-scan (FR-X-06)
app/(field)/v/[token]/page.tsx      # verify (SSR)
app/(office)/{login,inbox,cmr/[id]}/
app/api/internal/{captures,captures/[statusToken],confirm,office/*,health}/
lib/env.ts  lib/db.ts  lib/log.ts
lib/api/define-route.ts  lib/auth/{office-session,dal,scrypt}.ts
lib/cmr/{schema.ts,wire.ts,fields.ts(FIELD_REGISTRY),service.ts(KERNEL),state.ts}
lib/audit/{canonical,hash,chain}.ts          # pure
lib/validation/{rules,match,compare,evaluate,numbers}.ts   # pure, `now` injected
lib/extraction/{client,openrouter,mock,prompt,parse,pipeline,bootcheck}.ts
lib/storage/{index,postgres}.ts
lib/jobs/{boss,start,queues,sweeper,handlers/{extract,route,webhook,email}.ts}   # route/webhook/email = registered no-ops or absent in Phase 1
lib/legal/labels.ts (+ forbidden-phrase test)
lib/mail/{index,console,resend}.ts
lib/client/{queue,quality,preprocess,device}.ts   # browser-only
data/{ecmr-parties,eu-members,route-rules-meta}.json  data/borders/ne_50m_admin_0_countries.geojson
fixtures/cmr-images/*.jpg *.expected.json (*.mock.json optional)
scripts/{make-fixture-cmrs,eval-extraction,tamper-demo,demo-reset,check-model,keepalive}.ts
prisma/{schema.prisma,seed.ts,migrations/}   prisma.config.ts   i18n/request.ts  messages/{en,de,nl,pl}.json
render.yaml  docker-compose.yml  pnpm-workspace.yaml  vitest.config.ts  playwright.config.ts  .gitattributes
```
No `src/` directory (keeps SPEC §6 paths and the instrumentation file location trivial). Put the generated Prisma client at `generated/prisma` (gitignored; the `STACK.md` example uses `src/generated/...`, adjust).

Enforce layering with ESLint `no-restricted-imports` (pure domain imports only pure modules and zod; delivery imports services only) and a **Vitest guard test** that greps `app/` and `lib/` for `cmrRecord.update|auditEvent.create|cmrVersion.create|fileRef.create|webhookDelivery.create` outside `lib/cmr/service.ts`.

### Pattern 1: Mutation kernel (create + mutate)
**What:** two exported entry points in `lib/cmr/service.ts`. `createCmr(input)` inserts the record (idempotent by `captureKey`), blobs, `FileRef`s, `ShareLink`, the `captured` event, and the `extract` job in one tx. `mutate(cmrId, actor, fn)` locks the row, lets pure code decide, then writes version, events, projection columns, webhook rows and jobs.
**When:** every write. Chicken-and-egg: `mutate` needs an existing row to lock, so creation is its own function inside the same module.
**Details the planner must carry into tasks:**
- Interactive tx options: Prisma default is `maxWait 2000 ms`, `timeout 5000 ms`. A 20-way test on a pool of 10 queues transactions and will hit `maxWait`. Use `maxWait: 10_000, timeout: 20_000` in the kernel and a test pool (`max: 30`) larger than the fan-out. [ASSUMED: defaults taken from training knowledge of Prisma interactive transactions; the architecture sketch in `ARCHITECTURE.md` already uses explicit values]
- Retry on `40001`, `40P01`, `23505` up to 3 times (a `captureKey` race returns the existing record).
- `at` is `timestamptz(3)` (`@db.Timestamptz(3)`), created in app code (`new Date()` is ms precision), hashed as `at.toISOString()`. Re-reading returns the same ms, so no separate text column is needed.
- Hash object `{v:1, cmrId, seq, type, actor, payload, at, prevHash}`; run `JSON.parse(JSON.stringify(x))` before hashing and storing; **also store the canonical string** (`canonical Text`) on `AuditEvent` and `CmrVersion` and have `verifyChain` hash the stored string and check `JSON.parse(canonical)` deep-equals the jsonb column. This is cheap and closes the jsonb round-trip ambiguity (PITFALLS C6). Tamper edits to either column are then detected.
- Network calls are forbidden inside the tx (lock held). Mail, model, fetch all happen outside.
- `eventKey` unique column (e.g. `extract:<jobId>`) makes pg-boss at-least-once retries idempotent (PITFALLS C7).

### Pattern 2: Flags are derived, user assertions are data
`evaluate(versionData, order, moment, now)` returns `{flags, decision}` deterministically on every new version. Anything the human said that influences flags (the FR-B-19 choice "It is there" / "Not signed", `podAssertion`) is stored **inside the confirmed version's data** (hashed) and as the `confirmed` event payload, never as a free-floating flag. Then re-evaluation after an edit cannot drop or duplicate flags and clerk decisions stay sticky (a clerk `approved`/`rejected` is never auto-changed; a system `APPROVED` may revert to `NEEDS_REVIEW` when a later user edit introduces a mismatch).
- `POD_INCOMPLETE` (block): moment `delivery_pod` and box-24 signature and stamp both absent, and the user did not assert "present".
- `POD_SIGNATURE_DISPUTED` (warn): the user asserted "present" while the model found none. Never auto-approves (unit test pins it).
- `DUPLICATE_SUSPECTED` must be `warn` (SPEC calls it "soft", but success criterion 3 requires it to land in review, and FR-B-20 blocks on any warn).
- `EXTRACTION_PARTIAL` (warn, D-04), `EXTRACTION_FAILED` (block), `NOT_A_CMR` (block), `ORDER_UNMATCHED` (block), `ORDER_SUGGESTED` (warn), `DATA_MISMATCH` (warn), `LOW_CONFIDENCE` (warn), `RESERVATIONS_*` (warn), `QUALITY_OVERRIDE` (info; client reports overrides in the upload, stored in the `captured` event).
- Auto-approve = `AUTO_APPROVE` and exact printed `dsvOrderRef` match to an existing order and no block/warn flags and order comparison clean and (moment delivery -> box-24 evidence) and not `EXTRACTION_PARTIAL`. Model confidence is not an input (D-14). The user-confirmed path only lifts `LOW_CONFIDENCE`.

### Pattern 3: One field registry
`lib/cmr/fields.ts` `FIELD_REGISTRY`: per leaf path -> IRU box, legacy box, Convention article, type, `isKey`, group, editable. It drives the confirm screen (key fields), the office detail grouping and inline edit, the version diff, the validators and the `toCmrFields(wire)` mapper tests. Without it the three UIs and the validators drift.

### Pattern 4: Wire schema (flat) -> §8 mapper
Model returns a flat compact object (plain values, `{v,c}`/confidence only for the ~10 key fields and the three signatures, `documentType`, `pageNotes`, verbatim weight strings). A pure `toCmrFields(wire)` builds the SPEC §8 `Field<T>` tree and derives `source`. Tool schema = `z.toJSONSchema(wireSchema)`. Parse leniently in this order: take `tool_calls[0].function.arguments` (string) -> `JSON.parse` -> one-level repair of JSON-in-string objects (log each repair) -> `safeParse` per top-level key -> salvage valid keys, null the rest (D-04). `finish_reason: "length"` or no tool call -> retry once (auto mode) -> `EXTRACTION_FAILED`.
Add `toWire(cmrFields)` (inverse) used only by the mock and fixture tooling, with a round-trip unit test.

### Pattern 5: Mock mode returns an OpenRouter-shaped completion
`MockExtractionClient.extract()` returns the same `{raw, model, tokens, latencyMs}` as live, where `raw` is a chat-completion object (`choices[0].message.tool_calls[0].function.arguments` = JSON string of the wire object, `usage`, `model`, `id`, `provider`). The live parser then runs unchanged in both modes (PITFALLS T1: mock must not hide the integration risk).
- Scenario resolution order (only when `EXTRACTION_MODE=mock`): (1) multipart field/header `x-mock-scenario` (curl, Playwright), (2) the original `File.name` stem sent per page (preprocessing must keep it: `new File([blob], original.name)`), (3) otherwise the generic needs-review sample (D-05). Optional extra: a `?mock=<scenario>` query on `/s/{token}` copied into the capture metadata gives the hosted demo a no-UI way to pick a scenario; this is a discretion call and is not a picker UI.
- `fixtures/cmr-images/<stem>.expected.json` is ground truth; the mock derives the wire response with `toWire()`. Optional `<stem>.mock.json` overrides the raw response verbatim for failure scenarios (`schema`, `timeout`, `partial`, `length`).
- **Dates are relative.** Expected JSON uses tokens like `@today-1d`; the mock resolves them against `now` so FR-B-13 plausibility (-120..+7 days) keeps passing in the future. Validators take `now` as a parameter. The image generator renders fixed dates and `eval:extract` passes the fixture's reference date as `now`.

### Pattern 6: pg-boss bootstrap and Free-tier behaviour
- `instrumentation.ts`: `NEXT_RUNTIME === 'nodejs'`, skip when `NEXT_PHASE === 'phase-production-build'`, `RUN_WORKERS !== 'false'`, dynamic import, `globalThis.__boss` promise singleton shared by workers and route handlers (separate module graphs).
- `createQueue` every boot (idempotent). Queues: `extract` (`expireInSeconds: 90`, `retryLimit: 1`), `route`, `webhook` (`expireInSeconds: 30`), `email`. In Phase 1 only `extract` has a real handler; create the others so Phase 2/3 only add handlers.
- v12 `work()` facts [CITED: pgboss.io/api/workers]: handler receives an array; `localConcurrency` (default 1) is per process; each job has its own `AbortSignal` that fires on `expireInSeconds`, shutdown, or lost claim. Use `localConcurrency: 1` on Free (0.1 CPU).
- **Sweeper:** run once at worker start and every minute: records `PROCESSING` older than 2 min with no active/created job -> re-enqueue through the kernel (`eventKey` keeps it idempotent). Needed after wake-from-sleep and when a job exhausts its retries; **not** needed for the insert/enqueue gap (same tx via `fromPrisma`). Final failure: on `retryCount >= retryLimit` the handler catches, writes `EXTRACTION_FAILED` via the kernel and returns (job completes).
- Webhook outbox in Phase 1: kernel inserts `WebhookDelivery` rows for matching `WebhookSubscription`s (none exist until Phase 2) and **does not enqueue a `webhook` job**; Phase 2 adds the dispatcher and a startup sweep of undelivered rows. Unit/integration test with a seeded subscription proves rows are written atomically.
- `SIGTERM` -> `boss.stop({graceful:true})`; `boss.on('error', ...)` is mandatory.
- Free Postgres allows 100 connections [CITED: render.com/docs/blueprint-spec]; Prisma pool 10 + pg-boss 5 is fine.

### Pattern 7: Capture-token pages as thin client shells (adopt now)
`/s/[token]` and the status page render a shell whose HTML does not depend on the token; the token is read client-side and validated by `GET /api/internal/capture-links/{token}`. Costs nothing now and avoids a rewrite when Serwist arrives in Phase 4. No Server Component data fetching for token-specific data on these routes.

### Pattern 8: Tokens
Three distinct capabilities, never interchangeable: `CaptureLink.token` (opens `/s/`), `statusToken` (poll, confirm, re-scan; stronger), `ShareLink` VIEW token (read-only `/v/`). The done-screen QR encodes the **view** token. `publicId` (`CMR-XXXX-XXXX`, Crockford base32 without ambiguous glyphs, retry on unique collision) is a receipt number only and is shown only after the server acknowledged the upload.

### Anti-Patterns to Avoid
- **Writing `prisma.cmrRecord.update` (or any immutable-table create) outside the kernel.** Guard test above.
- **DB `now()` or `Date` objects in hashed data.**
- **Network inside the kernel tx.**
- **Accumulating flags instead of deriving them** (re-evaluation drift).
- **Per-test `deleteMany`/`TRUNCATE` on protected tables** (triggers reject it): reset the whole schema in integration global setup.
- **Auth only in `proxy.ts`**; do not add a `proxy.ts` in Phase 1 at all (it buffers bodies up to 10 MB).
- **Server-side re-encoding of originals** (D-10). No derived copies are needed in Phase 1: the client already outputs a JPEG <= 2400 px without EXIF, and Phase 1 shows originals directly. Skip thumbnails.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Canonical JSON | key-sorting `JSON.stringify` | `canonicalize` (RFC 8785) | Number formatting, unicode escapes |
| Transactional job enqueue | post-commit `send` + retry glue | `boss.send(..., {db: fromPrisma(tx)})` | Atomic with the write [CITED: pgboss.io/api/adapters] |
| Queue, retries, expiry | `setInterval` loops, own table | pg-boss | SKIP LOCKED, expiry, supervision |
| Session cookie | custom HMAC cookie | `jose` `SignJWT`/`jwtVerify` | Expiry, alg pinning |
| Password hashing | sha256 or custom | Node `crypto.scrypt` + `timingSafeEqual` | No native build |
| IndexedDB access | raw IDB callbacks | `idb` | |
| QR | own encoder | `qrcode` | |
| Multipart parsing | busboy glue | `await request.formData()` + manual limits | 4 x ~1 MB images; check `Content-Length` first |
| Image type validation | trust `Content-Type` | magic bytes + `sharp().metadata()` (format whitelist jpeg/png/webp) | |
| Tool JSON schema | handwritten JSON | `z.toJSONSchema()` | one source of truth |
| Locale handling | URL-prefixed routing | next-intl "without i18n routing" | stable QR URLs |
| Trigram matching | `pg_trgm` / library | ~30-line pure TS Dice/trigram in `lib/validation/match.ts` | Decided in research; deterministic and unit-testable |
| European number parsing | trusting the model's number | pure `parseEuropeanNumber("1.250,5" / "1 250" / "1,250")` on the verbatim string | PITFALLS C1 |

**Key insight:** the only things worth writing by hand in this phase are the domain-specific pure functions (hash chain assembly, evaluate, matching, validators, wire mapper, Laplacian, quality thresholds). Everything infrastructural has a library.

## Runtime State Inventory

Not applicable. Greenfield phase; no rename/refactor/migration. (Verified: the repo contains only docs, planning artifacts and `data/ecmr-parties.json`.)

## Common Pitfalls

### Pitfall 1: `pnpm install` fails on build scripts
**What goes wrong:** pnpm 12 blocks dependency lifecycle scripts and exits non-zero (`strictDepBuilds` default `true`) [CITED: pnpm.io/settings/build].
**How to avoid:** commit `pnpm-workspace.yaml` with an explicit `allowBuilds` map; never use `dangerouslyAllowAllBuilds`.
**Warning signs:** CI red on the first install; `sharp`/`prisma` missing binaries at runtime.

### Pitfall 2: Render Free has no pre-deploy step, tiny CPU and memory
**What goes wrong:** `preDeployCommand: pnpm prisma migrate deploy` is ignored or rejected on Free ("available for paid web services, private services, and background workers" [CITED: render.com/docs/deploys]). The runtime is 0.1 CPU / 512 MB [CITED: render.com/docs/blueprint-spec]. Next + Prisma + pg-boss + sharp in 512 MB is tight.
**How to avoid:** `startCommand: pnpm prisma migrate deploy && pnpm tsx prisma/seed.ts && pnpm start` (idempotent upsert seed). Keep `prisma` and `tsx` in `dependencies`. Build with `pnpm install --prod=false` semantics so dev deps exist for `next build`. Set `NODE_OPTIONS=--max-old-space-size=384`, `sharp.cache(false)`, `sharp.concurrency(1)`, `localConcurrency: 1`. Whether the Render **build** container can reach the DB's internal hostname is unverified, which is another reason not to migrate in `buildCommand`. [ASSUMED: memory settings; the runtime ceiling is documented, the right Node heap value is a tuning guess]
**Warning signs:** deploy succeeds but tables missing; OOM kills on first extraction.

### Pitfall 3: Free instance sleeps, cold start breaks the first upload
**What goes wrong:** after 15 min idle the service spins down (about 1 min to spin up) [CITED: render.com/docs/free]. A queued offline capture draining into a sleeping server hits a 30 s client timeout. The worker is down while asleep. Free instance hours are 750 per month per workspace, enough for one always-on service.
**How to avoid:** client upload timeout 60-90 s with jittered backoff (the idempotent retry makes this safe); external pinger every <= 10 min (UptimeRobot / cron-job.org; a GitHub Actions cron is a fallback only, it is not punctual) hitting `GET /api/health`; sweeper on boot. A service cannot ping itself awake.
**Warning signs:** receipts delayed after idle periods; `PROCESSING` records after a wake.

### Pitfall 4: Free Postgres expiry (30 days, 14-day grace) and demo reset
**What goes wrong:** free DB expires 30 days after creation [CITED: render.com/docs/free]; no backups; one free DB per workspace; triggers block `TRUNCATE`.
**How to avoid:** note the creation date in `docs/PROGRESS.md`; `scripts/demo-reset.ts` runs `ALTER TABLE ... DISABLE TRIGGER USER`, truncates, re-enables in `try/finally`, gated by `ALLOW_DEMO_RESET=true`, then reseeds (pg-boss tables are in a separate schema and can be left alone).

### Pitfall 5: The 20-way concurrency test passes for the wrong reason
**What goes wrong:** pool of 10 means only 10 run concurrently, or `maxWait` errors are swallowed and counted as passes.
**How to avoid:** test pool >= 30; assert all 20 calls resolve, seq is exactly 1..N, `verifyChain` valid; second test: 20 parallel `createCmr` with the **same** `captureKey` -> exactly one record, 1 created + 19 replays; third: `verifyChain` after a real round-trip with unicode ("Müller", "Łódź"), floats, nulls, nested arrays.

### Pitfall 6: Trigger-aware tooling
**What goes wrong:** seeds, tests and reset use `deleteMany`/`TRUNCATE` on `AuditEvent`/`CmrVersion`/`FileRef`/`Blob`; Prisma cascade deletes; hand-written trigger SQL gets CRLF on Windows.
**How to avoid:** no `onDelete: Cascade` to immutable tables; integration global setup drops and recreates the `public` and `pgboss` schemas, then `prisma migrate deploy`; `.gitattributes` `* text=auto eol=lf` plus `*.sql text eol=lf`; add a test that attempts UPDATE, DELETE and TRUNCATE on each protected table and expects an error.
**Windows tamper script:** `DISABLE TRIGGER USER` (not `ALL`, which touches FK system triggers and needs superuser).

### Pitfall 7: Mock-mode time bomb and hidden integration risk
See Pattern 5. Relative date tokens, injected `now`, OpenRouter-shaped completion. Also add 2-3 "bad model output" mock scenarios (invalid JSON in arguments, missing tool call, `finish_reason: length`) so D-04 salvage and `EXTRACTION_FAILED` are exercised in CI.

### Pitfall 8: Confirm after auto-approval
**What goes wrong:** extraction auto-approves a clean POD, then the phone still shows the confirm screen (driver may also have closed the app after 90 s). Which wins?
**How to avoid (recommendation, see Open Question 2):** evaluate immediately after extraction, so an independently verified POD is `APPROVED` without waiting for the phone (matches success criterion 3 and the "no typing" core value); the confirm screen still appears and its `user_confirmed` version re-runs `evaluate()`; a clerk decision is never changed; a user edit that introduces a mismatch moves a system `APPROVED` back to `NEEDS_REVIEW` with an audit event.

### Pitfall 9: Sha256 duplicate detection barely fires
The browser re-encodes every photo, so two photos of the same page never share bytes; sha256 duplicates only come from resubmitting the identical stored blob. The duplicate that fires in the demo is **order ref + capture moment**. Exclude `REJECTED` records (re-scan after rejection must not be flagged), compare only against earlier records, and run the check inside the same kernel transaction that writes `extracted` so two parallel uploads cannot both pass.

### Pitfall 10: Camera and secure context on a real phone
`crypto.randomUUID`, camera and IndexedDB behaviours on plain `http://192.168.x.x` fail or differ. Add a `getRandomValues` UUID fallback and test on a tunnel (Cloudflare Tunnel / ngrok) or the Render URL; set `allowedDevOrigins` for the tunnel host. Use `next build && next start` for e2e, never `next dev`.

### Pitfall 11: Quality-check thresholds on white A4
Mean luminance of a normal CMR photo is high; a naive "too bright" threshold rejects good photos. PITFALLS S3: a 512 px Laplacian under-measures text sharpness; compute on a ~1024 px grayscale copy. Keep thresholds as constants in one file with the measured value logged on `QUALITY_OVERRIDE`; real calibration needs phone photos (Phase 4). Include a blurred fixture to prove the Retake path in e2e.

### Pitfall 12: `proxy.ts` body truncation
Do not create `proxy.ts` in Phase 1. If one appears later, exclude `/api/internal/captures` or raise `proxyClientMaxBodySize` (10 MB default; 4 pages allowed).

### Pitfall 13: Prisma 7 specifics
`prisma.config.ts` with `import "dotenv/config"`; generator `prisma-client` with `output`; adapter mandatory; `Bytes` returns `Uint8Array` (wrap with `Buffer.from`); never `include` blob data in list queries (select explicitly); `globalThis` client singleton; run `prisma generate` in `postinstall`/build. (All from `CLAUDE.md`; listed so tasks include them.)

### Pitfall 14: `pg` TLS to Render external URL
Running `tamper-demo.ts` or the reset script from the laptop against the hosted DB needs the **external** URL and TLS. pg's handling of `sslmode=require` has been changing across versions. Test it in the early smoke deploy rather than on demo day. [ASSUMED]

## Code Examples

### Verified: transactional enqueue with Prisma 7
```typescript
// Source: https://pgboss.io/api/adapters  (requires Prisma v7+ and @prisma/adapter-pg)
import { fromPrisma } from 'pg-boss'
await prisma.$transaction(async (tx) => {
  await tx.order.create({ data: { item: 'widget', qty: 1 } })
  await boss.send('order-processing', { item: 'widget' }, { db: fromPrisma(tx) })
})
```

### Verified: boot-time model check (live response shape, queried 2026-11-02)
```typescript
// GET https://openrouter.ai/api/v1/models  (public)
//   data[i].id, data[i].architecture.input_modalities (e.g. ["text","image","video"]),
//   data[i].supported_parameters (contains "tools", "tool_choice", "structured_outputs"),
//   data[i].expiration_date (null today for the free vision models seen)
// GET https://openrouter.ai/api/v1/models/{slug}/endpoints
//   data.endpoints[i].provider_name, .supports_tool_choice {none,auto,required,function}
export async function checkModel(slug: string, mode: 'forced' | 'auto') {
  const m = await getJson(`${BASE}/models`)                       // cache per boot
  const model = m.data.find((x: any) => x.id === slug)
  if (!model) throw new Error(`Unknown OpenRouter slug ${slug}`)
  if (!model.architecture.input_modalities.includes('image')) throw new Error('No image input')
  if (!model.supported_parameters.includes('tools')) throw new Error('No tool support')
  const ep = await getJson(`${BASE}/models/${slug}/endpoints`)
  const ok = ep.data.endpoints.some((e: any) =>
    mode === 'forced' ? e.supports_tool_choice?.function === true : e.supports_tool_choice?.auto === true)
  if (!ok) throw new Error(`No endpoint supports tool_choice=${mode}`)
  if (model.expiration_date) log.warn({ slug, exp: model.expiration_date }, 'model expires')
}
```
Run at worker start in live mode (log, do not crash the web app) and as `pnpm check:model`. In mock mode skip. Free vision slugs exist today (for example `google/gemma-4-31b-it:free`, `nvidia/nemotron-3.5-super-vl:free`, both with `tools` and `tool_choice` in `supported_parameters`) but D-01 says the user chooses; do not hard-code.

### Parent-row lock + hash append (shape to implement, not copy blindly)
```typescript
// lib/cmr/service.ts - see ARCHITECTURE.md Pattern 1/2; Phase 1 additions:
//  - stored `canonical` text, `eventKey` unique, tx options { maxWait: 10_000, timeout: 20_000 }
const [rec] = await tx.$queryRaw<LockedCmr[]>`
  SELECT id, "currentVersion", "reviewStatus", "headSeq", "headHash" FROM "CmrRecord"
  WHERE id = ${cmrId} FOR UPDATE`
```
Keeping `headSeq/headHash` on `CmrRecord` (updated by the kernel) saves a `findFirst` on events and lets the receipt/verify page show the head without a join.

### Lost-response offline test (Playwright)
```typescript
// Exactly-once proof: let the server process the upload, drop the response, then retry.
await page.route('**/api/internal/captures', async (route, req) => {
  if (!seen++) { await route.fetch(); await route.abort('failed'); }   // first attempt: server stored it, client never heard
  else await route.continue()                                         // retry with the same captureKey
})
// assert: exactly 1 CmrRecord for that captureKey; the retry got 200 (replay); receipt shown once.
await context.setOffline(true) // separate test: queue while offline, then setOffline(false) + 'online' drains once
```

### Hash round-trip integration test shape
```typescript
// Real Postgres: write via mutate(), re-read via a fresh prisma client, verifyChain(events, versions, files)
// payloads include "Müller", "Łódź", 0.85, 1e21-safe ints, nested arrays, null values
expect(verifyChain(loaded)).toEqual({ valid: true, versionsValid: true, filesValid: true })
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `middleware.ts` | `proxy.ts` (Node), not used in Phase 1 | Next 16 | No auth in proxy |
| `next lint` | `eslint .` | Next 16 | script in package.json |
| Prisma engines + `.env` auto-load | `prisma.config.ts`, driver adapter, `dotenv` | Prisma 7 | explicit config |
| pnpm runs all dep scripts | `allowBuilds` allow-list, `strictDepBuilds` | pnpm 10+/12 | explicit approval |
| pg-boss `send` after commit | `fromPrisma(tx)` in tx | pg-boss 12 docs | transactional outbox |
| Render pre-deploy for migrations | not available on Free | n/a | migrate in start command |

**Deprecated/outdated:** `next-pwa`, `@serwist/next` under Turbopack, `prisma@latest` (RC), TypeScript 7.x with current typescript-eslint, `~anthropic/claude-sonnet-latest` alias.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Prisma interactive transaction defaults are `maxWait` 2 s and `timeout` 5 s | Pattern 1 | Low; explicit values are set anyway |
| A2 | `NODE_OPTIONS=--max-old-space-size=384`, `sharp.cache(false)`, `localConcurrency 1` are sensible for 512 MB / 0.1 CPU | Pitfall 2 | Medium; tune after the first Render run, watch for OOM |
| A3 | Render build container may not reach the DB internal hostname, so migrating in `startCommand` is safer | Pitfall 2 | Low; start-command migration works either way |
| A4 | `pg` TLS handling of `sslmode=require` against Render external URL may need explicit `ssl` options | Pitfall 14 | Low; found in the early smoke deploy |
| A5 | pnpm virtual-store directory names are shortened on Windows by default, so the ~100 char repo path is likely fine | Environment | Medium; Wave 0 `pnpm install && pnpm build` settles it, fallback is `C:\dev\cmr-flow` |
| A6 | Chrome Android can offer install without a service worker | Summary item 4 | Low; "installable" is a Phase 4 acceptance item (NFR-03) |
| A7 | Blur/luminance thresholds from synthetic fixtures will not match real phone photos | Pitfall 11 | Medium; constants isolated for Phase 4 calibration |
| A8 | UptimeRobot/cron-job.org free tiers allow a <= 10 min interval | Pitfall 3 | Low; any pinger works, GitHub Actions cron is the fallback |
| A9 | slopcheck was not run; legitimacy rests on registry facts (downloads, repos, no install scripts) plus the CLAUDE.md STACK research | Package audit | Low; mainstream packages, covered by one human checkpoint |

## Open Questions (RESOLVED)

1. **Node major: 22 or 24?**
   - What we know: `CLAUDE.md` pins Node 24 (a "fixed decision"). This machine has Node 22.17.0 (nvm for Windows is installed, so 24 is installable). Every pinned package accepts >= 22.12 (`canonicalize` >= 22, `pg-boss` >= 22.12, `vitest` ^22.12). Local and Render should match.
   - What's unclear: whether the user wants to install Node 24 locally.
   - Recommendation: ask once; default to "develop and deploy on the same major". If no answer, use 22 locally, set `NODE_VERSION` on Render to the same major, and set `engines: ">=22.12"`.
   - RESOLVED: Node 24 (CLAUDE.md fixed decision) is installed in plan 01-01 Task 1 (human checkpoint); falling back to 22 needs the user's explicit OK there.
2. **Auto-approve before the phone confirm?** (Pitfall 8)
   - Recommendation: approve on independent signals right after extraction; confirm re-evaluates; clerk decisions are sticky. This reads criteria 2 and 3 together. Needs a quick confirmation because it affects when `cmr.approved` fires.
   - RESOLVED: approve on independent signals right after extraction via `decideInTx` (plan 01-08 Task 3); phone confirm (01-11) and office edits (01-10) re-run `decideInTx`; clerk decisions are sticky.
3. **Early smoke deploy vs D-09 timing.**
   - D-09 says deploy near the end. ARCHITECTURE strongly advises an earlier skeleton deploy (triggers, pg-boss schema, bytea, migration ordering on Render). Recommendation: do a throwaway smoke deploy of the scaffold plus kernel after the integration tests pass (Wave 2), keep the official deploy as the last wave. Planner/user to confirm this is acceptable.
   - RESOLVED: D-09 is a locked user decision; the deploy stays in plan 01-12 (last wave). No throwaway smoke deploy; the risks are covered by local integration tests and the 01-12 smoke script.
4. **Seed order data.** SPEC §19 gives routes and special flags only. The planner must define invented parties, goods, plates and relative `plannedPickupDate`s (fixed dates for 100006/100007), including enough variation for the SUGGESTED and UNMATCHED scenarios.
   - RESOLVED: invented seed orders with parties, goods, plates and relative/fixed pickup dates are defined in plan 01-05 Task 3.
5. **Mock scenario hook for the hosted demo.** Header/filename covers tests; a `?mock=` query on the capture URL is the only no-UI way to choose a scenario on a phone with the camera input. Include or not (discretion).
   - RESOLVED: included (Claude's discretion under D-05): plan 01-06 Task 1 forwards `?mock=` from the capture URL; the server honours it only when `EXTRACTION_MODE=mock` (01-07).
6. **Free-model reliability.** PITFALLS C4 says never use `:free` on the demo path; D-01 chooses it. Not a Phase 1 issue (mock), but record it for Phase 4: 20 req/min, 50 req/day under 10 credits, 1000/day at or above [CITED: openrouter.ai/docs/api-reference/limits], and free endpoints may log prompts.
   - RESOLVED: deferred to Phase 4 (live-model tuning); Phase 1 runs mock mode. D-03 warnings go into `docs/PRIVACY.md` and `.env.example` (plan 01-07).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node.js | everything | yes | 22.17.0 (pins say 24; all pins accept >= 22.12) | install Node 24 via nvm-windows (installed at `C:\Program Files\nvm`) |
| pnpm | FND-01 | no | not on PATH; registry latest 12.16.1 | `corepack` 0.33.0 present, but `corepack enable` writes into the Node install dir (may need admin); alternative `npm i -g pnpm@12` or `corepack enable --install-directory <user dir>` |
| npm | tooling | yes | 10.9.2 | — |
| Docker CLI + Compose | local Postgres | yes | 28.2.2 / v2.37.1-desktop.1 | — |
| Docker daemon | local Postgres | **no** (pipe `dockerDesktopLinuxEngine` not found) | Docker Desktop installed at `C:\Program Files\Docker\Docker` | start Docker Desktop (WSL2); no other fallback is free |
| Ports 3000 / 5432 / 5433 | dev server, DB | free (no listener found) | — | host port 5433 if 5432 taken |
| Git | repo | yes | 2.49.0 | — |
| Windows long paths | pnpm store paths | **no** (`LongPathsEnabled = 0`, `git config core.longpaths` unset) | repo path about 98 chars | enable (admin, registry) + `git config core.longpaths true`; fallback clone to `C:\dev\cmr-flow` |
| psql | ad-hoc DB inspection | no | — | `docker exec` into the container, or a Node script |
| Python / pip | slopcheck | yes (3.13) | install was blocked by permissions | not required |
| GitHub CLI | repo/CI | yes | — | — |
| Render account, GitHub remote | FND-08 | unknown | — | needed before the deploy wave |
| Playwright browsers | e2e, fixtures | not installed | — | `pnpm exec playwright install chromium` (add webkit in Phase 4) |
| OpenRouter key | live extraction | no | — | mock mode (Phase 1 default) |
| External pinger account | keep-alive | unknown | — | UptimeRobot / cron-job.org |

**Missing dependencies with no fallback:** running Docker daemon (start it); Render account and a pushed GitHub remote for the deploy wave.
**Missing dependencies with fallback:** pnpm (install), long paths (enable or short path), Node 24 (22 is acceptable if the user agrees).

## Test Strategy

`.planning/config.json` has `workflow.nyquist_validation: false`, so the formal Validation Architecture section is intentionally replaced by this planner-facing test strategy.

### Framework
| Property | Value |
|----------|-------|
| Unit | Vitest 5.0.5, project `unit` (pure, no DB, no network), runs in seconds |
| Integration | Vitest project `integration`: real Postgres 17 (`cmr_test`), global setup resets `public` + `pgboss` schemas then `prisma migrate deploy`; pool >= 30; `fileParallelism: false` for DB files |
| E2E | Playwright 1.64.1, Pixel 7 (Chromium), `webServer` = `next build && next start` with `EXTRACTION_MODE=mock`, test DB, worker on |
| Quick run | `pnpm vitest run --project unit` |
| Full run | `pnpm test && pnpm test:e2e` |

### Requirement -> test map
| Req | Behavior | Type | Notes |
|-----|----------|------|-------|
| FR-T-01 | canonical + dataHash stable for key order, unicode, numbers | unit | fixtures with known JCS vectors |
| FR-T-02 | 20-way `mutate()` gives seq 1..N, valid chain; 20-way same-`captureKey` creates one | integration | pool >= 30 |
| FR-T-02/03 | hash survives DB round-trip (unicode, floats, nulls) | integration | fresh client re-read |
| FR-T-03 | tamper payload / prevHash / version data / file bytes / seq gap each detected | unit (in-memory) + integration (via trigger bypass) | |
| FR-T-05 | UPDATE, DELETE, TRUNCATE rejected on AuditEvent, CmrVersion, FileRef, Blob | integration | |
| FR-T-06 | `tamper-demo` makes `/v` show failure; re-enables triggers on error | integration + e2e | |
| FR-T-04 / D-12 | verify page strings come from `legalLabels`; forbidden phrases absent (EN and DE) in `app/ lib/ messages/` | unit | exclude the test and label file itself from the grep |
| FR-B-13..15 | validators, matching tiers (exact / scored >= 0.8 with 0.15 gap / suggested / unmatched), order comparison +-5 % | unit | `now` injected |
| FR-B-19/20, D-14, FR-X-03/04 | evaluate table: clean POD auto-approves; scored-only match never; `POD_SIGNATURE_DISPUTED` never; partial never; reservations, mismatch, NOT_A_CMR, duplicate -> review | unit | table-driven, one row per scenario in D-17 |
| FR-B-10/11, D-04 | OpenRouter-shaped mock parsed by the live parser; salvage; invalid JSON; no tool call; `length` | unit | |
| FND-09 | boot check against recorded `/models` + `/endpoints` JSON fixtures (no network) | unit | |
| FR-B-09 | upload limits, magic bytes, per-page sha256 mismatch -> 422, replay -> 200 | integration | |
| FR-B-06/07 | `laplacianVariance` on synthetic sharp/blurred arrays; luminance | unit | pure function |
| FR-B-08 | offline queue drains once; lost-response replay creates one record | e2e | recipe above |
| FR-B-01..05,16..19 | scan -> confirm -> receipt; POD hint; blocking hint | e2e (scenarios 1 and 2 of SPEC §20) | |
| FR-O-01..03 | login, inbox default filter, detail, edit creates version, approve/reject | e2e (scenario 5) | |
| FR-X-06 | rejected capture shows reason + re-scan on status page | e2e | |
| FND-04 | worker starts once under `next start`; sweeper re-enqueues a stuck record | integration | |
| layering | no writes to protected tables outside the kernel | unit (grep) | |

### Sampling
- Per task commit: `pnpm lint && pnpm typecheck && pnpm vitest run --project unit`
- Per wave merge: add `--project integration`
- Phase gate: lint, typecheck, unit, integration, Playwright (scenarios 1, 2, 5, 6 of SPEC §20; 3 and 4 are Phases 2-3) all green, then the deployed-URL smoke checklist.

### Wave 0 gaps
- [ ] `vitest.config.ts` with `unit` and `integration` projects, `tests/setup/db.ts` global setup
- [ ] `playwright.config.ts` (Pixel 7, webServer, test env)
- [ ] fixture set (D-17 scenarios + one blurred) so e2e has inputs
- [ ] `.github/workflows/ci.yml` (Postgres service, Node pinned, `pnpm install --frozen-lockfile`)

## Security Domain

`security_enforcement` is not disabled in config, so this section applies.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|------------------|
| V2 Authentication | yes (office only) | scrypt + `timingSafeEqual`, env-seeded users, simple per-IP login attempt delay |
| V3 Session Management | yes | `jose` JWT in `httpOnly`, `secure`, `sameSite=lax` cookie; `SESSION_SECRET` from env; expiry |
| V4 Access Control | yes | `requireRole` in every office page and handler; capture/status/view tokens are distinct capabilities; no IDOR via `publicId` (receipt only) |
| V5 Input Validation | yes | zod on every body/query; upload limits; magic bytes; model output is untrusted input (zod + salvage) |
| V6 Cryptography | yes | sha256 via Node `crypto`; 32-byte random tokens (`crypto.randomBytes`, base64url); never hand-roll |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Token guessing / `publicId` as secret | Spoofing | 32-byte tokens; `publicId` ~40 bits is a receipt only |
| Driver self-confirms POD (money point) | Tampering / Repudiation | independent-signal auto-approval; explicit box-24 acknowledgement; `POD_SIGNATURE_DISPUTED` never auto-approves; audit with actorRef |
| Malicious upload (polyglot, huge, bomb) | Tampering / DoS | magic bytes + `sharp` metadata with `limitInputPixels`, 4 x 10 MB, `Content-Length` pre-check, MIME whitelist |
| Stored XSS via extracted text | Tampering | React escaping only; never `dangerouslySetInnerHTML`; same for reservations text |
| Prompt injection from document text | Tampering | tool output validated by zod; text never executed or used as instruction downstream |
| PII in immutable chain | Information disclosure | pseudonymous `actorRef` only; names in mutable `ActorProfile` (D-11) |
| Audit tampering by DB owner | Tampering | triggers are layer two; honest "tamper-evident" wording; head hash published in the receipt/verify page |
| Secrets in logs | Information disclosure | pino `redact` for authorization, cookies, base64; never log images or full extraction at info |
| Free OpenRouter logging prompts | Information disclosure | only invented fixtures; documented (D-03) |
| Auth bypass via `proxy.ts` only | Elevation | no proxy auth; DAL checks in each handler |
| CSRF on office POSTs | Tampering | `sameSite=lax` + Origin check in `defineRoute` for mutating methods |
| Rate limiting, CSP, API key hashing | various | **Phase 4 (NFR-06)**; Phase 1 only enforces upload limits and sets `X-Content-Type-Options: nosniff` on file responses |

## Phase Decomposition and Ordering (for the planner)

Coarse granularity says about one plan, but 40 requirements will not fit one executable plan. Recommended: **one phase, 6 plan waves**, each ending with green tests, thin slice first.

| Wave | Content | Requirements | Parallel? | Exit criterion |
|------|---------|--------------|-----------|----------------|
| 0 | Human env checklist; scaffold; **Spike A** (Next 16 + Turbopack + Prisma 7 adapter + pg-boss 12 + `fromPrisma` in `instrumentation.ts`, built and run with `next build && next start`); long-path `pnpm install && build` check; CI | FND-01, part FND-04 | tasks partly | `pnpm dev/build/test/lint/typecheck` work; a queued job runs after `next start`; path decision made |
| 1a | Pure domain: zod §8 + wire schema + `FIELD_REGISTRY`; canonical/hash/`verifyChain`; validators; matching; compare; `evaluate`; `legalLabels`; data files + zod loaders; Natural Earth download | FR-T-01, FR-T-03 (pure), FR-B-13/14/15, FR-B-19/20 (pure), FR-X-03/04 (pure), FND-05 | yes, all independent | unit suite green, no DB |
| 1b | Prisma schema (statusToken, captureKey, projection columns, headSeq/headHash, canonical columns, eventKey, ActorProfile, Blob, OfficeUser, CaptureLink, ShareLink, WebhookSubscription/Delivery, GeoCache optional), hand-edited trigger migration, docker-compose, seed (idempotent) | FR-T-05, FND-06 | parallel with 1a | migration applies on a clean DB; trigger test passes |
| 2 | Kernel (`createCmr`, `mutate`, outbox rows), Storage, `defineRoute`/DAL/env, **concurrency and round-trip integration tests**, boss bootstrap + queues, `POST /captures` (idempotent, limits) | FND-02, FND-03, FND-04, FR-T-02, FR-T-03 (loader), FR-B-09 | partly | 20-way + round-trip + replay tests green; `curl` upload creates a record. **Suggested checkpoint: early smoke deploy.** |
| 3 | `ExtractionClient` mock + live + boot check; extraction pipeline handler; sweeper; polling and confirm endpoints; minimal fixture generator + D-17 scenarios; `eval:extract`; kernel hooks for duplicates | FND-07, FND-09, FR-B-10, FR-B-11, FR-B-16, FR-X-04 | fixtures parallel with client | curl upload with a scenario header ends `APPROVED` or `NEEDS_REVIEW` with correct flags in the DB |
| 4 | UIs in parallel: (a) field flow `/s`, status page, offline queue, quality, confirm, done; (b) office login/inbox/detail/edit/approve; (c) `/v` verify + `tamper-demo` | FR-B-01..08, 17, 18, 19, FR-O-01..03, FR-T-04, FR-T-06, FR-X-06 | 3 parallel tracks | Playwright scenarios 1, 2, 5, 6 pass locally |
| 5 | `render.yaml`, start-command migrate + seed, health endpoint, keep-alive pinger, demo reset, deploy, hosted smoke checklist, `docs/PROGRESS.md` | FND-08 | sequential | success criterion 5 on the live Frankfurt URL |

Ordering rules: (1) nothing in Wave 4 starts before the Wave 2 integration tests are green; (2) i18n keys are added in the first component (EN and DE; NL/PL files exist and fall back to EN by merging over the EN catalog); (3) fixtures are on the critical path for e2e, so schedule the minimal generator early in Wave 3; (4) the verify page can start as soon as `verifyChain` and the loader exist, in parallel with the pipeline.

## Spikes (each time-boxed; failure branches named)

| # | Spike | Why | Fallback if it fails |
|---|-------|-----|----------------------|
| S1 | Next 16.4.4 (Turbopack) + Prisma 7.10.1 adapter + pg-boss 12.38.0 started from `instrumentation.ts`, `fromPrisma(tx)` enqueue from a route handler, worker logs it, after `next build && next start` and after a dev HMR restart | Four fresh majors in one process; `serverExternalPackages` need | add `pg-boss` / `@prisma/adapter-pg` to `serverExternalPackages`; if `fromPrisma` fails, post-commit `send` + sweeper |
| S2 | `pnpm install && pnpm build && pnpm test` in the current long path | D-08 | enable long paths; else clone to `C:\dev\cmr-flow` |
| S3 | Early Render smoke deploy: migrate in start command, trigger migration, `pgboss` schema creation, worker alive, bytea insert 4 MB | de-risks Wave 5 | adjust start command / DB URL; see Open Question 3 |
| S4 | iPhone Safari + Android: `<input capture>`, canvas decode, IndexedDB ArrayBuffer, offline then online drain (needs HTTPS tunnel) | iOS is the least documented area | keep baseline `<input>` flow; log device facts; real-device pass is fully due in Phase 4 |

Serwist is deliberately not spiked in Phase 1 (moved to Phase 4 with NFR-03).

## Project Constraints (from CLAUDE.md)

- Fixed stack: Next.js App Router + TypeScript strict + Tailwind PWA; Prisma + PostgreSQL + pg-boss; files in Postgres behind `Storage`; OpenRouter via `ExtractionClient` interface with mock mode; pnpm; Docker Compose; Render Frankfurt with `render.yaml`. Version pins: Node 24 (see Open Question 1), TypeScript ~5.9.3, Prisma 7.10.1 (not 8.x RC), pg-boss 12.x, zod 4.x, Next 16.x.
- Work milestone by milestone; finish each with passing tests and a short note in `docs/PROGRESS.md`. Requirement IDs go in commits and tests.
- Pure, unit-tested route engine and hash chain before UI. (Route engine is Phase 2; the hash chain is Phase 1 Wave 1a.)
- Secrets only in `.env` (gitignored); keep `.env.example` current. Validate all API input with zod. All UI strings via next-intl (no hard-coded English).
- Principles: no login for field users; original bytes never altered, audit append-only and hash-chained; AI not trusted blindly, never invent values (`null` + low confidence); rules are data; honest legal wording ("verified digital copy", "digital CMR (eCMR-ready)"); mobile-first (>= 48 px targets, base 18 px, high contrast, offline queue); no real personal data in repo.
- No DSV logo or branding; neutral name "CMR Flow".
- Commands to create in M0: `dev`, `db:up`, `db:migrate`, `db:seed`, `test`, `test:e2e`, `eval:extract`, `lint`, `typecheck` (plus `check:model`, `db:reset-demo`).
- If a requirement is unclear or conflicts with principles, stop and ask; update `docs/SPEC.md` (and `CLAUDE.md` if fixed) when a decision changes. Items needing that update from this research: Render Free has no pre-deploy command (D-09 wording, SPEC §24.3); SPEC FR-B-16 polls by `publicId` but §24.1 introduces `statusToken` (use `statusToken`).
- GSD workflow: do not edit repo files outside a GSD command.

## Sources

### Primary (HIGH confidence)
- https://render.com/docs/free : Free web service spin-down (15 min, about 1 min spin-up), 750 h/month, SMTP ports blocked, Free Postgres 30-day expiry + 14-day grace, 1 GB, no workers/cron on Free (fetched 2026-11-02)
- https://render.com/docs/deploys : pre-deploy command only for paid web services, private services, background workers
- https://render.com/docs/blueprint-spec : Free web 0.1 CPU / 512 MB, Free Postgres 0.1 CPU / 256 MB / max 100 connections, `postgresMajorVersion`, `fromDatabase`, `generateValue`, `region: frankfurt`
- https://pgboss.io/api/adapters : `fromPrisma(tx)`, Prisma v7+ with `@prisma/adapter-pg`
- https://pgboss.io/api/workers : v12 `work()` options, handler array, per-job `AbortSignal`
- https://pnpm.io/settings/build : `allowBuilds`, `strictDepBuilds` default true, `dangerouslyAllowAllBuilds`
- https://openrouter.ai/docs/api-reference/limits : free model limits (20 rpm; 50/day under 10 credits, 1000/day at or above)
- https://openrouter.ai/api/v1/models and `/models/{slug}/endpoints` (live, 2026-11-02): response shape, free vision + tools slugs, `supports_tool_choice`
- npm registry (2026-11-02): versions, engines, no install scripts, weekly downloads (see audit table)
- Local machine probes (2026-11-02): Node, pnpm, Docker daemon, LongPathsEnabled, ports
- `CLAUDE.md`, `docs/SPEC.md` (§7, §8, §9, §14, §19, §20, §24), `.planning/research/{ARCHITECTURE,PITFALLS,SUMMARY}.md`, `.planning/phases/01-.../01-CONTEXT.md`

### Secondary (MEDIUM confidence)
- https://www.prisma.io/docs/orm/v7/prisma-client/deployment/traditional/deploy-to-render : Prisma's own Render guide runs migrations as a Pre-Deploy Command (paid); search results did not confirm build-time access to the internal DB URL
- https://community.render.com : 512 MB is a runtime cap; builds run in a larger container (older staff reply)

### Tertiary (LOW confidence)
- Pinger service interval limits (A8) and `pg` TLS behaviour (A4): not verified

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH (pins verified on npm; engines checked against Node 22.17)
- Architecture: MEDIUM-HIGH (kernel design is first-principles + docs; the 20-way test and Spike S1 convert it to HIGH)
- Render Free deployment: MEDIUM (limits documented; memory behaviour with Next + sharp unmeasured)
- Pitfalls: MEDIUM-HIGH
- Mobile/iOS behaviour: LOW-MEDIUM (needs real devices, Spike S4)

**Research date:** 2026-11-02
**Valid until:** 2026-11-16 for version pins and Render/OpenRouter facts (fast-moving; the whole project window is about two weeks)
