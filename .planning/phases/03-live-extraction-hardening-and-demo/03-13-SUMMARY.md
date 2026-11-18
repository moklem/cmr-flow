---
phase: 03-live-extraction-hardening-and-demo
plan: 13
subsystem: docs
tags: [render, deploy, runbook, demo-script, spec, privacy, claude-md]
requires:
  - phase: 03-10
    provides: admin demo reset contract (endpoint, page, typed word RESET, response shape)
  - phase: 03-07
    provides: replay extraction mode and fallback
  - phase: 03-06
    provides: token-free offline shell
provides:
  - render.yaml with ALLOW_DEMO_RESET true, warnings and commented extraction settings
  - docs/DEPLOY.md with the new reset rule, Free model limits and the Database recreation runbook
  - docs/DEMO.md pitch script (arrival-led), honest claims, checklist, four-stage fallback chain
  - SPEC sections 15, 21, 24.3, 16 and new 24.14 (Phase 3 decisions)
  - CLAUDE.md Fixed decisions amended (free non-Anthropic model, EXTRACTION_MODE=replay)
  - PRIVACY.md items 11 and 12, PROGRESS.md Phase 3 status
affects: [03-11, 03-12]
tech-stack:
  added: []
  patterns: []
key-files:
  created: [docs/DEMO.md]
  modified: [render.yaml, docs/DEPLOY.md, .env.example, docs/SPEC.md, CLAUDE.md, docs/PRIVACY.md, docs/PROGRESS.md]
key-decisions:
  - "The locked extraction model appears only as a marked placeholder (docs/EVAL.md, line starting Locked setting:) in DEMO.md, SPEC 24.14 and DEPLOY.md; plan 03-12 fills it"
  - "render.yaml keeps EXTRACTION_MODE=mock as the active value; the live settings are commented placeholders until plan 03-12 sets them in the dashboard"
requirements-completed: []
duration: about 40 min
completed: 2026-11-18
---

# Phase 3 Plan 13: Deployment documents, pitch script and spec amendments Summary

**Config and documents now agree on the resettable pitch instance: reset flag true with a strong-password rule and a switch-off date, a database recreation runbook with the 2026-12-02 deadline, an arrival-led pitch script with a four-stage fallback chain, SPEC 24.14, and CLAUDE.md fixed decisions for the free non-Anthropic model and replay mode.**

## Accomplishments

- `render.yaml`: `ALLOW_DEMO_RESET` is `"true"` with a comment (admin login, CSRF, typed RESET, strong `BACKOFFICE_USERS` password, back to false after 2026-12-09); commented placeholders for `EXTRACTION_MODE`, `EXTRACTION_MODEL`, `EXTRACTION_TOOL_CHOICE`, `EXTRACTION_REASONING`, `EXTRACTION_FALLBACK`, `EXTRACTION_REPLAY_SET` and `EXTRACT_MAX_SWEEPS=1`; `OPENROUTER_API_KEY` is `sync: false` with no value; header notes that the service was created through the connector so `DATABASE_URL` is set by hand.
- `docs/DEPLOY.md`: old "stays false" and "never set true" rules replaced; Postgres dates (created 2026-11-03, expires 2026-12-03); "Free model limits" paragraph (50 per UTC day for the account, 20 per minute, ledger blind to hosted calls); "Database recreation runbook" in nine steps; section 6 leads with the admin reset button and its exact contract; model rows and data rules updated for live free endpoints.
- `docs/DEMO.md` (new): arrival-QR-led script (problem, arrival and one picture, reservations POD, API plus webhook plus verify plus tamper, KPIs, route checker advisory, close), honest-claims list, pre-pitch checklist, fallback chain (live, pre-processed records, replay for fixture uploads only, mock with 1 to 3 minute redeploy).
- `docs/SPEC.md`: section 21 rewritten with a pointer to DEMO.md and step 4 marked Phase 4; NFR-05 and the 24.3 line no longer say "spot-checked"; section 16 env block no longer shows an Anthropic slug and lists `replay` and `EXTRACTION_FALLBACK`; new 24.14 with ten decision bullets.
- `CLAUDE.md`: only the Extraction bullet in Fixed decisions and the Constraints Extraction line changed (4 lines: 2 removed, 2 added); the Anthropic example slug is gone from the bullet.
- `docs/PRIVACY.md`: item 11 (token in the cached offline shell, accepted risk, with its limits) and item 12 (the reset deletes the whole audit history by design); `.env.example` documents the destructive flag.
- `docs/PROGRESS.md`: Phase 3 status block with the open full-run e2e issue from plan 03-10.

## Task Commits

1. **Task 1: render.yaml, DEPLOY.md, .env.example** - `7638614` (docs)
2. **Task 2: DEMO.md, SPEC, CLAUDE.md, PRIVACY.md, PROGRESS.md** - `d203dba` (docs)

## Deviations from Plan

**1. [Rule 2 - Missing critical documentation] PRIVACY.md and PROGRESS.md edits (not in the plan's files list)**
- Requested by the orchestrator: the service worker shell risk note (plan 03-06 threat T-03-25 said 03-13 writes it into PRIVACY.md and SPEC 24.14), the reset-deletes-audit-history note, and the open e2e issue.
- **Commit:** d203dba

**2. [Rule 2 - Consistency] SPEC section 16 env block amended**
- It showed `EXTRACTION_MODEL=anthropic/claude-sonnet-5` and `forced`, contradicting D-01 and the plan's "no Anthropic slug as recommended model". Now empty with a comment, `auto`, and `replay` and `EXTRACTION_FALLBACK` listed.
- **Commit:** d203dba

**3. DEPLOY.md extra wording (small)**
- Section 1 variable table and section 8 data rules also mentioned mock-only behaviour; adjusted to live free endpoints. **Commit:** 7638614.

No code changes. REQUIREMENTS.md and ROADMAP criterion 3 already carried the D-10 wording (no "spot-checked" left anywhere in `docs/SPEC.md`, REQUIREMENTS.md or ROADMAP.md).

## Verification

- Task 1 and Task 2 automated checks pass (reset value true, no forbidden DEPLOY phrases, runbook, `fromDatabase`, `2026-12-02`, DEMO words, `EXTRACTION_MODE=replay` and `D-01` in CLAUDE.md, `24.14` present, `spot-checked` count 0).
- `grep sk-or` and a 40-character key-like scan over every written file: no hit.
- `pnpm lint` and `pnpm typecheck`: clean. `pnpm vitest run --project unit`: 80 files, 976 tests pass. Playwright not run, no live OpenRouter call, `.env` not read.

## Known Stubs

Intentional placeholders, owned by later plans: the locked model name in `docs/DEMO.md`, `docs/SPEC.md` 24.14 and the commented `render.yaml` settings (plan 03-11 locks, plan 03-12 fills), and the Postgres dates in DEPLOY.md section 4 (plan 03-12 replaces them with the recreated database's dates).

## Issues for the user

- `CLAUDE.md` generated sections "STOP-SHIP FINDINGS" and "Technology Stack" (copied from `.planning/research/STACK.md`) still recommend `anthropic/claude-sonnet-5` and describe Anthropic behaviour. They were left untouched on purpose (plan limits CLAUDE.md edits to the Extraction lines); they now conflict with D-01 and could be pruned.
- REQUIREMENTS.md NFR-06 and NFR-07 stay "Pending": this plan only documents them; plan 03-12 verifies on the hosted instance. The plan frontmatter lists them, so mark them complete there if you prefer.
- The 13 failures of the loaded-machine Pixel 7 run are noted in `docs/PROGRESS.md`; a clean full run on an idle machine is needed before plan 03-12.

## Self-Check: PASSED

- Files exist: docs/DEMO.md, render.yaml, docs/DEPLOY.md, docs/SPEC.md, CLAUDE.md, docs/PRIVACY.md, docs/PROGRESS.md.
- Commits 7638614 and d203dba exist.
