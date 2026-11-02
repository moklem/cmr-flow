# Walking Skeleton — CMR Flow

**Phase:** 1
**Generated:** 2026-11-02

## Capability Proven End-to-End

A person opens a capture link `/s/{captureToken}` on a phone without logging in, sends one photo of a CMR, receives a receipt number (`CMR-XXXX-XXXX`), and the public verify page `/v/{viewToken}` reads the record back from Postgres and confirms "Integrity check passed: this record has not changed since it was received".

Skeleton plans: 01-01 (scaffold + runtime spike), 01-02 (failing e2e, pure hash chain, schema + immutability triggers), 01-03 (Storage, `createCmr` kernel, capture endpoint, thin capture page, verify page -> e2e green). Plans 01-04 to 01-11 widen this exact path; 01-12 deploys it.

## Architectural Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Framework | Next.js 16.4.4 App Router, TypeScript ~5.9.3 strict, React 19.3.1, Turbopack build; one app for pages, route handlers and the worker | Fixed decision (CLAUDE.md); one deployable unit on Render |
| Runtime | Node 24 locally (nvm-windows) and on Render (`NODE_VERSION=24`) | Fixed pin; same major locally and hosted |
| Data layer | PostgreSQL 17 + Prisma 7.10.1 (`prisma-client` generator, output `generated/prisma`, `@prisma/adapter-pg`, `prisma.config.ts` with dotenv) | Fixed decision; Prisma 8 is an RC |
| Files | Postgres `bytea` (`Blob`) behind `lib/storage` `Storage` interface; originals are the exact received bytes with sha256 on receipt; derived copies are separate FileRefs (none needed in Phase 1) | D-10, FND-03; can move to S3 later |
| Write path | Single kernel `lib/cmr/service.ts`: `createCmr()` (creation, idempotent by `captureKey`) and `mutate()` (row lock `SELECT ... FOR UPDATE`, versions, events, projections, webhook outbox rows, jobs in one transaction); guard test forbids writes elsewhere | FND-02, D-13 |
| Integrity | RFC 8785 canonical JSON (`canonicalize`) + sha256 hash chain per record; app-generated ms ISO `at`; stored canonical string; pseudonymous `actorRef` + kind in the chain, names in mutable `ActorProfile`; DB triggers reject UPDATE/DELETE/TRUNCATE on AuditEvent, CmrVersion, FileRef, Blob; wording "tamper-evident" | D-11, D-12, D-13, FR-T-* |
| Jobs | pg-boss 12.38 on the same DB, started from `instrumentation.ts` (nodejs only, `globalThis` singleton `getBoss()`), queues extract/route/webhook/email/sweep, transactional enqueue via `fromPrisma(tx)`, sweeper every minute | FND-04, D-06 |
| Extraction | `ExtractionClient` interface; `EXTRACTION_MODE=mock` returns OpenRouter-shaped completions from `fixtures/cmr-images/*.expected.json`; live client is plain `fetch` to OpenRouter with `EXTRACTION_TOOL_CHOICE=forced|auto` and a boot check; user picks the slug | D-01, D-02, D-04, D-05, FND-09 |
| Decisions | Pure `lib/validation/*` (validators, matching, comparison, `evaluate`) applied in-kernel by `lib/cmr/decide.ts`; flags are derived, user assertions are hashed data; auto-approval only on exact order ref + independent signals | D-14, D-16, FR-B-13..20 |
| Field auth | None. Three distinct 32-byte capability tokens: CaptureLink token (`/s/`), statusToken (poll/confirm/status), VIEW ShareLink token (`/v/`, files); `publicId` is only a receipt | Principle 1, SPEC §24.1 |
| Office auth | `OfficeUser` table seeded from `BACKOFFICE_USERS` (scrypt hashes), jose HS256 session cookie (httpOnly, sameSite lax, 8 h), `requireOfficePage` / `requireOfficeUser` in every page and handler, Origin check on mutating requests; no `proxy.ts` | FR-O-01, RESEARCH Pitfall 12 |
| API boundary | `lib/api/define-route.ts`: zod-parsed body/query/params, `{ error: { code, message, details? } }` error shape, auth + csrf options | CLAUDE.md "zod on all API input"; base for `/api/v1` in Phase 2 |
| UI | Tailwind 4 CSS-first tokens from UI-SPEC (`app/globals.css` `@theme`), hand-built components in `components/ui`, `components/field`, `components/office`, lucide-react icons; field pages are thin client shells (token read client-side) so Phase 4 can add a service worker without rewrites | UI-SPEC, RESEARCH Pattern 7 |
| i18n | next-intl without routing; cookie `NEXT_LOCALE`; messages split per namespace file `messages/{locale}/{namespace}.json` (common, field, status, verify, office, flags, legal), NL/PL fall back to EN; legal wording only from `lib/legal/labels.ts` with a forbidden-phrase test | NFR-05 groundwork, D-12 |
| Client capture | `<input type=file capture=environment>`, canvas preprocessing (EXIF via createImageBitmap, <= 2400 px, JPEG 0.85), Laplacian/luminance quality check on a 1024 px sample, `idb` offline queue with ArrayBuffer pages and exactly-once `captureKey` | FR-B-04..08 |
| Testing | Vitest projects `unit` (pure) and `integration` (real Postgres `cmr_test`, schema reset + `migrate deploy` in global setup); Playwright Pixel 7 against `next build && next start` on `cmr_e2e`; CI on GitHub Actions | NFR-09 groundwork |
| Deployment target | Render Free web service + Render Free Postgres 17, region Frankfurt, `render.yaml` Blueprint; migrations + idempotent seed in the start command (no pre-deploy on Free); external keep-alive pinger; demo reset script | D-06, D-09, FND-08 |
| Local dev | Docker Compose `postgres:17` on host port 5433 with databases cmr, cmr_test, cmr_e2e; Windows long paths enabled, `.gitattributes` eol=lf, cross-platform scripts (tsx, no `FOO=bar`, no `rm -rf`) | D-08 |
| Directory layout | No `src/`: `app/(field)/{s,status,v}`, `app/(office)/{login,inbox,cmr/[id]}`, `app/api/internal/*`, `lib/{audit,cmr,validation,extraction,jobs,storage,api,auth,client,legal,mail,data,office,uploads}`, `components/{ui,field,office}`, `data/`, `fixtures/`, `scripts/`, `prisma/`, `messages/`, `tests/{unit,integration,e2e}` | SPEC §6 paths, simple instrumentation location |

## Stack Touched in Phase 1

- [x] Project scaffold (framework, build, lint, test runner) — plan 01-01
- [x] Routing — `/s/[token]`, `/v/[token]`, `/api/internal/captures`, `/api/health` — plans 01-01, 01-03
- [x] Database — real write (`createCmr`: record, blobs, FileRefs, hash-chained event, ShareLink, job) and real read (verify page loads and re-verifies the chain) — plans 01-02, 01-03
- [x] UI — capture page "Take photo" + "Send CMR" wired to the capture API, receipt + verify link — plan 01-03
- [x] Deployment — documented local full-stack run (`pnpm db:up && pnpm build && pnpm start`, exercised by Playwright) from plan 01-03; Render Frankfurt deployment in plan 01-12, once the capture-to-review path works (D-09)

## Out of Scope (Deferred to Later Slices)

- Route checker (ORS, Natural Earth countries crossed, rules engine), `CUSTOMS_BORDER` flag — Phase 2
- `/api/v1` REST API, API key auth on requests, webhook dispatcher/retries/HMAC, OpenAPI docs (Phase 1 only writes webhook outbox rows) — Phase 2
- Orders page, capture QR sheet, KPI header, order-level `podStatus` — Phases 2-3
- Module A (digital CMR creation, driver stepper, signatures, PDF, email, delivery signing, void) — Phase 3
- Live OpenRouter tuning and eval on real phones, service worker (Serwist), Lighthouse, rate limits, CSP, NL/PL translations, full Playwright matrix incl. WebKit — Phase 4
- Box-24 crop/bbox, sampling of auto-approved records into review, external anchoring of the head hash, scenario picker UI — deferred ideas (CONTEXT.md)

## Subsequent Slice Plan

Each later phase adds one vertical slice on top of this skeleton without altering its architectural decisions:

- Phase 2: DSV staff see whether a trip can run on the digital CMR alone (route checker), manage capture QR codes and KPIs, and DSV systems pull records and receive signed webhooks through `/api/v1` (handlers added to the existing `route`/`webhook` queues; outbox rows already written by the kernel).
- Phase 3: A clerk creates a digital CMR (eCMR-ready) from an order, the driver completes and signs it at pickup, and the consignee signs box 24 at delivery, all through the same `mutate()` kernel and verify page.
- Phase 4: The live vision model, real-device PWA/offline polish, security/privacy hardening, full e2e suite and the resettable demo instance.
