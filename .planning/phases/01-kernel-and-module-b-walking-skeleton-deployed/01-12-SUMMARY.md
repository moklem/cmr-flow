---
phase: 01-kernel-and-module-b-walking-skeleton-deployed
plan: 12
subsystem: deploy
tags: [render, deploy, keep-alive, demo-reset, mailer, smoke, pan-zoom, field-flow]

requires:
  - phase: 01-10
    provides: office field grid and order panel
  - phase: 01-11
    provides: driver status page and done screen
provides:
  - render.yaml, Mailer (console and Resend), demo reset script, hosted smoke script, keep-alive workflow, docs/DEPLOY.md
  - Live deployment at https://cmr-flow.onrender.com (Render Free web service and Postgres 17, Frankfurt)
  - scripts/build.mjs (raises the V8 heap for next build only; Render applies the 384 MB runtime cap to the build too)
  - Pan/zoom viewer (lib/client/zoom-math.ts, components/ui/PanZoomImage.tsx) for the office and the phone
affects: [phase-2, phase-4]

tech-stack:
  added: [libphonenumber-js (min build, added later by quick task 261104-j72)]
  patterns:
    - "Render Free has no pre-deploy step, so the start command runs prisma migrate deploy, the idempotent seed and next start"
    - "The hosted smoke script is the post-deploy check: health, upload, extraction DONE, NEEDS_REVIEW, verify page"

key-files:
  created:
    - render.yaml
    - lib/mail/index.ts
    - lib/mail/console.ts
    - lib/mail/resend.ts
    - scripts/demo-reset.ts
    - scripts/smoke-deploy.ts
    - scripts/build.mjs
    - .github/workflows/keepalive.yml
    - docs/DEPLOY.md
    - lib/client/zoom-math.ts
    - components/ui/PanZoomImage.tsx
  modified:
    - package.json
    - .env.example
    - docs/PROGRESS.md
    - docs/SPEC.md

key-decisions:
  - "Deploy through the Render connector instead of a Blueprint: web service and free Postgres created by the connector, environment variables set there; render.yaml stays as the documented blueprint"
  - "Free tier limits accepted for the demo: the service sleeps when idle, the free Postgres expires 30 days after creation (created 2026-11-03, expires 2026-12-03), no backups; EXTRACTION_MODE=mock on the hosted app"
  - "Build heap raised only inside scripts/build.mjs (1536 MB); the 384 MB runtime cap stays"

patterns-established:
  - "Phone walkthroughs on the hosted app drive follow-up changes as GSD quick tasks that amend the SPEC in dated sections (24.4 to 24.8)"

requirements-completed: [FND-08]

duration: about 3 days including the walkthrough-driven changes
completed: 2026-11-09
---

# Phase 1 Plan 12: Render deploy, keep-alive, demo reset and real-phone walkthrough Summary

**CMR Flow runs on Render (Frankfurt) at https://cmr-flow.onrender.com; the hosted smoke check passes and the user ran the real-phone and laptop walkthroughs.**

## Accomplishments

- **Deploy artifacts (Task 1).** `render.yaml`, the Mailer behind an interface (console now, Resend when a key exists), `scripts/demo-reset.ts` (keeps orders, capture links, users and API keys, refuses a non-local database without `ALLOW_DEMO_RESET`), `scripts/smoke-deploy.ts`, the keep-alive workflow and `docs/DEPLOY.md`.
- **Hosted deploy (Task 2).** Repository pushed to GitHub, web service and free Postgres created in Frankfurt through the Render connector, environment set (mock extraction, `APP_BASE_URL`, back-office users, `SESSION_SECRET`). The first build failed on the missing `DATABASE_URL`, the second ran out of memory in the Next type check under the 384 MB cap; `scripts/build.mjs` fixed the second.
- **Smoke and walkthrough (Task 3).** The hosted smoke check passes after every redeploy. The user walked the phone flow on a real phone and the back office on a laptop several times; each pass produced changes (below).
- **Walkthrough-driven changes.** Pan/zoom viewer for the office and the phone (this plan), then four quick tasks recorded in `docs/SPEC.md`: 24.4 (no wait after Send, strict quality gate, always human approval), 24.5 (driver confirms a readable and signed document), 24.6 and 24.7 (click-through screens without scrolling, zoomable photo, breadcrumbs, way back, retake a page) and 24.8 (driver contact after Send). The earlier phone confirm screen and auto-approval were retired.

## Verification (final state)

- `pnpm lint` and `pnpm typecheck` clean.
- `pnpm test`: 57 files, 582 tests passed (unit and integration against Docker Postgres).
- `pnpm test:e2e`: 45 passed, 0 failed, 0 skipped (Pixel 7 project, mock extraction).
- Hosted smoke check against https://cmr-flow.onrender.com: PASS (health, upload, extraction DONE, NEEDS_REVIEW, verify page).

## Deviations

- Deployed with the Render connector, not by applying the Blueprint in the dashboard. The keep-alive is the GitHub workflow fallback; an external pinger (UptimeRobot) was not set up.
- The plan's phone confirm screen and auto-approval behaviour were replaced after the walkthroughs (SPEC 24.4 to 24.7); the plan text describes the older behaviour.

## Known limits carried forward

- The live OpenRouter path has never run (needs the user's key and model slug; `pnpm check:model`, `pnpm eval:extract`).
- Quality thresholds are uncalibrated on real photos (Phase 4).
- No test on old Android or iOS Safari 16 or WebKit; German copy not reviewed by a native speaker.
- The free Postgres expires 2026-12-03 and has no backups; the free service sleeps when idle.
