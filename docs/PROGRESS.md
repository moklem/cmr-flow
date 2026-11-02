# CMR Flow progress

## Phase 1: Kernel and Module B walking skeleton (deployed)

- [x] 01-01 Scaffold, tooling, local Postgres, runtime spike (Next 16 + Prisma 7 + pg-boss 12)

### Decisions

- Node 24 (fixed decision); `.nvmrc` = 24, `engines.node >= 24`.
- Windows long paths enabled (registry + `git config core.longpaths true`); repo stays in the current long path (D-08).
- Local Postgres 17 maps to host port 5433; databases `cmr`, `cmr_test`, `cmr_e2e`.
- pnpm 12 with an `allowBuilds` allow-list in `pnpm-workspace.yaml`; no `dangerouslyAllowAllBuilds`.
- No `proxy.ts` / `middleware.ts` (it buffers upload bodies); auth is checked in handlers.
