---
quick_id: 261201-aa1
slug: auto-approve-at-80-percent-order-match
date: 2026-12-01
status: complete
---

# Quick task 261201-aa1: Automatic approval at an order match of at least 0.80

User decision 2026-12-01 replaces SPEC 24.4 "always human approval". Amendment: SPEC 24.15.

## What changed

- `lib/validation/auto-approve.ts` (pure rule), `lib/cmr/auto-approve-guard.ts` (kernel re-check), `lib/cmr/decide.ts` (approves at the first reading, reopen rules for system approvals), `lib/cmr/service.ts` (guard), `lib/cmr/kernel-types.ts`, `lib/extraction/pipeline.ts`.
- Env `AUTO_APPROVE_MIN_MATCH` (default 0.8, above 1 = off): `lib/env.ts`, `.env.example`, `render.yaml`.
- Back office EN and DE: chip, note, decision row, KPI "approved automatically today".
- Docs: SPEC 24.15 and superseded markers, CLAUDE.md, PROJECT.md, API.md, DEPLOY.md, DEMO.md, PROGRESS.md.

## Verification

| Check | Result |
|---|---|
| `pnpm lint`, `pnpm typecheck` | clean |
| `pnpm test` (unit and integration) | 124 files, 1433 tests passed |
| Playwright Pixel 7: scan-pod-clean, office-review, kpi-inbox, api-v1, demo-reset | 16 passed |
| `pnpm test:e2e:auto` | 1 passed |

## Commits

735ba8c (rule, env, decision, kernel guard, tests), 28a3bff (back office), 1b7d527 (e2e), plus the docs commit.
