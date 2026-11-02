---
phase: 01-kernel-and-module-b-walking-skeleton-deployed
plan: 10
subsystem: back-office
tags: [office-edit, field-grid, order-match, version-diff, audit-tab, next-intl, playwright, kernel]

requires:
  - phase: 01-04
    provides: mutate() kernel, loadHistory, verifyRecord
  - phase: 01-05
    provides: FIELD_REGISTRY, applyEdits, confidenceTone
  - phase: 01-08
    provides: decideInTx (manualOrderId), trigramSimilarity
  - phase: 01-09
    provides: office session, defineRoute auth/csrf, RecordHeader, PageImages, FlagChip, StatusChip
provides:
  - editFields / linkOrder (lib/cmr/office-edit.ts): office corrections as new versions and audited order links, re-evaluated by decideInTx
  - Registry-driven field grid with inline edit, order match panel (accept suggestion, search, link)
  - Flags / Versions (field-level diff) / Audit trail tabs on the record page
  - versionDiff (pure), searchOrders (pure), fieldLabel (pure) and the complete `fields` message namespace (EN, DE)
affects: [01-11, 01-12]

tech-stack:
  added: []
  patterns:
    - "Server renders every tab panel, the client tablist only hides the inactive ones"
    - "Field labels via the `fields` namespace and lib/cmr/field-label.ts; raw paths never reach the UI"
    - "Office corrections: mutate -> applyEdits -> decideInTx -> version + events + projection, same shape as extraction"

key-files:
  created:
    - lib/cmr/office-edit.ts
    - lib/cmr/diff.ts
    - lib/cmr/order-search.ts
    - lib/cmr/field-label.ts
    - lib/cmr/versions.ts
    - "app/api/internal/office/cmrs/[id]/edit/route.ts"
    - "app/api/internal/office/cmrs/[id]/order/route.ts"
    - app/api/internal/office/orders/route.ts
    - "app/(office)/cmr/[id]/RecordTabs.tsx"
    - components/office/FieldGrid.tsx
    - components/office/FieldRow.tsx
    - components/office/OrderPanel.tsx
    - components/office/FlagsTab.tsx
    - components/office/VersionsTab.tsx
    - components/office/AuditTab.tsx
    - messages/en/fields.json
    - messages/de/fields.json
    - tests/unit/cmr/diff.test.ts
    - tests/unit/cmr/order-search.test.ts
    - tests/integration/office-edit.test.ts
    - tests/e2e/office-edit-verify.spec.ts
  modified:
    - "app/(office)/cmr/[id]/page.tsx"
    - messages/en/office.json
    - messages/de/office.json
    - tests/e2e/office-review.spec.ts
    - docs/SPEC.md
    - docs/PROGRESS.md

key-decisions:
  - "A clerk edit or order link never promotes a record to APPROVED; approval stays an explicit clerk action (T-01-55). A system approval that stops holding is still reverted, and an office decision stays sticky"
  - "A hand-picked order is remembered via the last `matched` event (by: office) and passed as manualOrderId on later edits, so re-running the scoring cannot drop it; editing the printed order reference itself releases it"
  - "An edit that changes nothing (same values, same sources) writes no version and no event"
  - "GET /orders ranks in memory (substring first, then trigram per word) over at most 500 orders; no pg_trgm"
  - "Edit values may also be a list of strings (documentsHandedOver), beyond the plan's string/number/boolean/null"

patterns-established:
  - "Labels: fieldLabel(path, t, goodsLineLabel) for any path including goods[n].x"
  - "Tabs: RecordTabs takes ready-made server nodes as panels"

requirements-completed: [FR-O-03]

duration: ~70 min
completed: 2026-11-02
---

# Phase 1 Plan 10: Office edits, order panel and record tabs Summary

**The office record page now shows every SPEC section 8 field grouped by box with confidence tone, lets a clerk correct a field inline (a new hash-chained version, flags re-derived) and link an order by suggestion or search, and has Flags, Versions (was/now diff) and Audit trail tabs. Edit-then-verify (SPEC scenario 5) passes end to end.**

## Performance

- **Tasks:** 2 of 2
- **Files:** 21 created, 6 modified

## Accomplishments

- **Edits through the kernel.** `editFields` applies `applyEdits(..., 'office')` and runs `decideInTx`; the result is version n+1 (reason `office_edit`, leaf source `office`, confidence 1.0), an `office_edit` event with the edited paths (the kernel adds `version: {versionNo, dataHash}` to it), the refreshed projection and webhooks. Flags are re-derived, not accumulated: on the 100008 record, fixing packages 9 to 10 removes DATA_MISMATCH and keeps RESERVATIONS_DELIVERY. A clerk's approval stays when they edit afterwards (sticky).
- **Order panel.** Shows Matched / Suggested / No order linked, the linked order, suggested candidates with scores and Accept suggestion, and a search that links any seeded order. `linkOrder` writes a `matched` event `{ by: 'office', orderId }`, removes ORDER_SUGGESTED / ORDER_UNMATCHED, and (manual links are never exact references) does not auto-approve.
- **Field grid.** Six groups from `FIELD_REGISTRY`; each row has the label, IRU box number, value ("Not found" when empty), tone icon plus percentage, source, and a 40 px pencil with an `aria-label`. Goods lines are one table each. Inline editor by registry type, Save change / Discard edit, toast "Saved as version n".
- **Tabs.** Accessible tablist (arrow keys, Home, End). Flags tab with detail text; Versions newest first with reason, actor, time, data fingerprint and a field-level diff using the text prefixes "was" and "now" (struck through / ok tone, never colour alone) plus a separate list for confidence-only changes; Audit tab with "Chain verified (n entries)" or "Chain broken at entry n" computed live by `verifyRecord`, and the event table with role and profile name ("Name removed" if redacted).
- **Labels.** `fields.json` (EN, DE) covers every registry field and is checked against the registry by a unit test. DATA_MISMATCH details and the LOW_CONFIDENCE field list now show labels such as "Packages (total)" instead of `goods.packagesTotal` (closes the 01-08 note).
- **Routes.** `POST .../cmrs/{id}/edit`, `POST .../cmrs/{id}/order`, `GET /api/internal/office/orders?q=`, all behind `defineRoute` (session; Origin check on POST).

## Task Commits

1. **Task 1: Field grid with inline office edits and the order match panel** - `4059101`
2. **Task 2: Flags, Versions (diff) and Audit trail tabs; edit-then-verify e2e** - `2a19cff`

## Verification

- `pnpm lint` and `pnpm typecheck`: clean.
- `pnpm test` (unit + integration): 44 files, 432 tests pass (400 before; +9 diff, +9 order search and labels, +13 office-edit integration, +1 EN/DE parity file from the new messages).
- `pnpm test:e2e`: 20 of 20 specs pass on Pixel 7 against `next build && next start` (16 earlier + 4 new in `office-edit-verify`). `office-review.spec.ts` needed one change: "No flags." now sits in the Flags tab, so the spec opens that tab first.
- The T-01-55 guard was proven necessary: with it disabled, the "edit never approves" integration test fails (record becomes APPROVED).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A hand-linked order would be lost on the next edit**
- **Found during:** Task 1 design/tests
- **Issue:** every edit re-runs matching in `decideInTx`; a clerk-picked order that scoring cannot find falls back to SUGGESTED/UNMATCHED, silently undoing the link.
- **Fix:** `manualOrderOf()` reads the last `matched` event; if it was `by: office` for the current order, it is passed as `manualOrderId` (unless the printed order reference is itself edited). Integration test: link, then edit, link survives.
- **Files:** lib/cmr/office-edit.ts, tests/integration/office-edit.test.ts
- **Commit:** 4059101

**2. [Rule 2 - Missing critical] Edits could trigger a system auto-approval**
- **Found during:** Task 1 (threat model T-01-55: "clerk approval stays an explicit action")
- **Issue:** after a clerk fixes the last flagged value, `decideInTx` would approve the record under the system actor and send `cmr.approved`.
- **Fix:** `holdApproval()` keeps such a record in NEEDS_REVIEW and drops the system `approved` event and webhook. Documented in SPEC 24.3.
- **Commit:** 4059101

**3. [Rule 1 - Bug] E2E pollution of the shared database**
- **Found during:** full e2e run
- **Issue:** linking a record to order 100002 made the later clean-POD spec in `office-review` a duplicate (same order and moment, non-rejected), so it was no longer auto-approved.
- **Fix:** the specs that link a record reject it at the end (rejected records are not duplicates).
- **Commit:** 2a19cff

### Plan adjustments (not bugs)

- The plan's e2e text "was 13 / now 14" does not match the fixtures: the 100008 CMR has 9 packages and the order 10, so the spec asserts "was 9" and "now 10".
- The `orders` search returns a plain array (as the plan says); results also carry `score`.
- Edit values additionally accept an array of strings, needed for `documentsHandedOver`.
- Extra files: `lib/cmr/versions.ts`, `lib/cmr/order-search.ts`, `lib/cmr/field-label.ts`, `tests/unit/cmr/order-search.test.ts` (it also holds the label-completeness test).
- An edit that changes nothing returns `changed: false` with no version; the UI shows "Nothing changed, no new version was created."
- The record page keeps a short "Key details" list (moment, origin, captured, decision, reject reason) above the tabs; order reference, consignee and city moved into the grid.
- TDD: tests and implementation were committed together per task, as in earlier plans.

## Known Limitations / Not Verified

- DE copy (`fields.json`, new `office.json` keys) is machine-assisted and not reviewed by a native speaker.
- No screenshot review, axe or Lighthouse run; the record page was only checked through Playwright assertions at 1280 x 800 in Chromium. The grid shows all ~110 registry rows (no "hide empty" toggle), which is long for a mostly empty record.
- The Audit tab runs `verifyRecord` on every page view and so reads all stored page bytes; fine for the demo, not for large records or high traffic.
- The order search scans at most 500 orders in memory; the seeded table has 10.
- Only the registry-driven fields can be edited; successive carriers are not editable and not in the grid.
- Sessions are stateless (an removed office user keeps access until expiry); unchanged from 01-09.
- Tab keyboard handling, inline edit and the order panel were only exercised in Chromium (Pixel 7 project).

## Known Stubs

None.

## Threat Flags

None beyond the plan. Mitigations in place: T-01-52 (zod body, registry path/type checks, 422 INVALID_EDIT including `__proto__` and out-of-range goods index; every edit a new hashed version), T-01-53 (`office_edit` / `matched` events by an office actor; Versions and Audit tabs show them), T-01-54 (`auth: 'office'` + `csrf` on POST; 401/403 tested), T-01-55 (`holdApproval`, manual links never exact), T-01-56 (q 1..100, at most 500 scanned, at most 10 returned).

## Self-Check: PASSED

- Files exist: lib/cmr/{office-edit,diff,order-search,field-label,versions}.ts, the three route files, RecordTabs.tsx, FieldGrid/FieldRow/OrderPanel/FlagsTab/VersionsTab/AuditTab.tsx, messages/{en,de}/fields.json, the four test files.
- Commits 4059101 and 2a19cff exist in `git log`.
