---
quick_id: 261205-arc
slug: pitch-archive-records-search-demo
date: 2026-12-05
status: complete
---

# Quick task 261205-arc: summary

16 invented archive records (orders DSV-RD-2026-100201..100216) built through the real kernel, backdated by a seed-only
clock, photos labelled as sample images; `DEMO_ARCHIVE_RECORDS` for the demo reset, `pnpm pitch:archive` locally.
Route column removed from the records list; search also matches the delivery city. Details: `docs/PROGRESS.md`
(2026-12-05) and SPEC 24.17.

Executed inline by the main session (the `gsd-sdk` CLI is not installed here, so the subagent workflow could not run).

Verified locally: typecheck and lint clean; `pnpm test` 1445 passed before the last fixes, then the 3 failing
(kernel guard, seed order count) and related suites re-run green; browser check of the records list, search and audit trail.

Not done: hosted Render instance (set DEMO_ARCHIVE_RECORDS=true, redeploy, Demo reset); Playwright suite not re-run.
