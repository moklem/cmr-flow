# CMR Flow progress

## Phase 1: Kernel and Module B walking skeleton (deployed)

- [x] 01-01 Scaffold, tooling, local Postgres, runtime spike (Next 16 + Prisma 7 + pg-boss 12)
- [x] 01-02 Full Phase 1 schema, DB immutability triggers, pure hash chain, failing skeleton e2e (RED until 01-03)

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
