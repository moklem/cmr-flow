# CMR Flow progress

## Phase 1: Kernel and Module B walking skeleton (deployed)

- [x] 01-01 Scaffold, tooling, local Postgres, runtime spike (Next 16 + Prisma 7 + pg-boss 12)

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
