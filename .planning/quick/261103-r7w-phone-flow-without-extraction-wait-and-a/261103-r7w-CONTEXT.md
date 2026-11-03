# Quick Task 261103-r7w: Phone flow without extraction wait and always human approval - Context

**Gathered:** 2026-11-03
**Status:** Ready for planning (decisions are LOCKED, made by the user after a real walkthrough of the hosted app)

<domain>
## Task Boundary

Phase 1 gap-closure change. Re-shape the phone flow so the driver never waits for the extraction, and make approval always human. Do NOT push and do NOT deploy (a push redeploys the live Render service; the orchestrator pushes after the gates). Commit atomically with explicit paths, never `git add -A`, never touch `.planning/config.json`, commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

</domain>

<decisions>
## Implementation Decisions (locked)

### 1. Driver flow
language and name -> moment (pickup or delivery, as today) -> photo(s) -> STRICT on-device quality gate (blur, brightness, resolution; readability for the back office) -> Send -> immediate done screen with the receipt number, the verify QR and a status link.
NO processing wait, NO confirm screen, NO box-24 acknowledgement, NO order-number input, NO "is it signed?" question.
The upload already enqueues extraction in the background; the driver does not see its result.
Keep: offline queue, idempotent captureKey, retake, multiple pages, and the status page (still shows in review / rejected with reason / Scan again).

### 2. Quality gate
Only the quality gate, no OCR library. Make the existing gate (lib/client/quality.ts, quality-thresholds.ts, QualitySheet.tsx, PagesStep.tsx) strict: a clearly unreadable photo (blurry, too dark, too bright, too low resolution) must not be sendable without a deliberate step; "retake" is the primary action. Keep a secondary "send anyway" only if it stays logged as QUALITY_OVERRIDE (which already raises a back-office flag). Say in the SPEC that thresholds are still uncalibrated on real photos (Phase 4). Do not invent calibration numbers.

### 3. Signature check stays server-side, needs no driver input
lib/validation/evaluate.ts already raises the blocking flag POD_INCOMPLETE when a DELIVERY_POD has no document evidence of a receiver signature or stamp in box 24 (from the extraction). Make sure that path works with NO phone assertion (podAssertion absent) and that the flag stays visible in the back office. Remove the now-pointless phone-side assertion paths (podAssertion, POD_SIGNATURE_DISPUTED triggered only from the phone, PodHint, the "It is there / Not signed" choices), or leave them dormant only if removing them is risky; document whichever is done.

### 4. Order id
The order id is filled in or linked by the BACK OFFICE (existing order link / search in the record page and the automatic match from the extracted DSV order ref stay as suggestions). The driver never types an order number.

### 5. ALWAYS HUMAN APPROVED
Remove auto-approval entirely: no system approval path, no AUTO_APPROVE / AUTO_APPROVE_THRESHOLD / CONFIRM_THRESHOLD settings that exist only for it (lib/env.ts, lib/cmr/decide.ts, lib/validation/calibrate.ts, .env.example, render.yaml, docs/DEPLOY.md). FR-B-20 in docs/SPEC.md becomes "always human approved; the system only validates, flags and suggests". Every record with a finished extraction lands in the office review queue (NEEDS_REVIEW) and only a back-office user can approve it, so the `cmr.approved` webhook can only come from a human decision. Keep the sticky office decisions, the blocking flags that prevent approval, the audit chain and the kernel guard. Optional, small: a non-binding "no flags, ready to approve" hint in the inbox.

### 6. Retire what the new flow makes obsolete
The processing/confirm screens in the driver flow, the "awaiting phone confirmation" marker added earlier today (lib/cmr awaiting logic, inbox and record header markers), the user_confirmed version path and the confirm API only if nothing else needs them (if the confirm endpoint and version reason stay for compatibility, say so and keep their tests green; do not leave dead UI). CmrVersion immutability, audit hash chain and "every change is a new version" must stay intact; do not weaken DB triggers.

### 7. Docs and tests
Update docs/SPEC.md (FR-B-16..20 and a new section in the section 24.3 amendment style describing this decision and the date 2026-11-03), docs/PROGRESS.md, and the Phase 1 success-criteria wording in .planning/ROADMAP.md / REQUIREMENTS.md if they mention the driver confirm screen or auto-approval (wording only, keep IDs). All UI strings via next-intl (EN and DE). Update or replace the affected unit, integration and e2e tests (e2e specs scan-pod-approved, scan-pod-unsigned, skeleton, phone-flow-single-record, status-rejected, capture-offline and the office-review auto-approval spec all touch the old flow) so the final suite tests the new flow: photo -> quality gate -> send -> receipt immediately, record appears in the office queue, extraction result only visible to the office, clerk approves by hand, a bad photo is blocked by the gate, a delivery without a detected receiver signature carries POD_INCOMPLETE and cannot be approved.

### Acceptance
`pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm test:e2e` all pass (report real numbers). scripts/smoke-deploy.ts is updated to the new flow (no confirm step: upload, wait for extraction DONE, check the record appears with NEEDS_REVIEW, check the verify page). Report what was removed, what was kept dormant and why, the commits, and any open question.

### Claude's Discretion
How to split the work into tasks and commits; whether a dormant compatibility path is safer than removal for a given item (document it).

</decisions>

<specifics>
## Specific Ideas

Environment: Windows, Git Bash and PowerShell; Node 24 (`corepack enable` if pnpm missing); Docker Postgres on host port 5433 (`pnpm db:up`); Playwright e2e on port 3100 with DB cmr_e2e (one e2e run at a time). Earlier today a pan/zoom viewer (components/ui/PanZoomImage.tsx, ZoomViewer.tsx, lib/client/zoom-math.ts) and "every key field editable" confirm-screen work were added and the user likes the zoom design: keep the zoom viewer, it is used in the back office.

</specifics>

<canonical_refs>
## Canonical References

- docs/SPEC.md (FR-B-16..20, section 24.3), CLAUDE.md (principles: AI is not trusted blindly, integrity over identity, honest legal status).

</canonical_refs>
