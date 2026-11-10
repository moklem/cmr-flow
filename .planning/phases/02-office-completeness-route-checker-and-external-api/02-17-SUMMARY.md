---
phase: 02-office-completeness-route-checker-and-external-api
plan: 17
subsystem: ui
tags: [capture-links, qr, print, a4, next-intl, office, e2e]
requires:
  - phase: 02-12
    provides: listCaptureLinks, captureUrl, admin create and revoke routes
provides:
  - /capture-links page (clerks and admins view, admins create and revoke)
  - printable one-page A4 sheet with four-language instruction blocks
  - sidebar navigation with usePathname and print-hidden chrome
  - capture point row on the record page
  - nl and pl message catalogs (captureSheet namespace)
affects: [02-14]
tech-stack:
  added: []
  patterns: ["createTranslator + loadMessages for fixed-locale output; browser print stylesheet instead of a PDF library"]
key-files:
  created:
    - lib/office/capture-sheet.ts
    - app/(office)/capture-links/page.tsx
    - app/(office)/capture-links/CreateLinkForm.tsx
    - app/(office)/capture-links/RevokeButton.tsx
    - app/(office)/capture-links/[token]/print/page.tsx
    - components/office/CaptureSheet.tsx
    - components/office/PrintButton.tsx
    - messages/{en,de,nl,pl}/captureSheet.json
    - messages/{en,de}/captureLinks.json
    - tests/unit/office/capture-sheet.test.ts
    - tests/e2e/capture-sheet.spec.ts
  modified:
    - components/office/Sidebar.tsx
    - app/(office)/layout.tsx
    - app/(office)/cmr/[id]/page.tsx
    - app/globals.css
    - messages/en/office.json
    - messages/de/office.json
key-decisions:
  - "Sidebar takes a role prop (ready for plan 14's admin-only Integrations item) and highlights /inbox for /cmr/* pages too"
  - "The revoke button is a two-step control (Revoke, then Yes, revoke) and is hidden for already revoked links"
requirements-completed: [FR-O-05]
duration: 55min
completed: 2026-11-10
---

# Phase 2 Plan 17: Capture QR codes page and four-language A4 sheet Summary

Clerks and admins can open a list of capture QR codes and print a one-page A4 sheet per link with the location label, one 110 mm QR code (level M) and EN, DE, NL and PL instructions; only admins see the create form and Revoke buttons, and records show their capture point.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Capture links page and the four-language one-page A4 sheet | 84f8330 |
| 2 | Print styles, sidebar navigation, record origin label and the e2e spec | be2358f |

## What was done

- **Sheet blocks.** `buildSheetBlocks()` iterates the four locales with `createTranslator` over `loadMessages`, so the NL and PL text shows regardless of the viewer's cookie. `qrSvg()` uses `errorCorrectionLevel: 'M'`, margin 4. NL and PL texts are machine translations, to be spot-checked (SPEC 24.3).
- **Pages.** `/capture-links` lists label, created date, state (icon plus text), capture count and an Open sheet link. The admin-only create form and Revoke buttons render only for `role === 'admin'` (clerks see a hint instead). The print page renders the label as a React text node outside the SVG, a 110 mm QR (about 10 px per module for a typical URL), a 2 by 2 grid of language blocks with `break-inside-avoid`, and a Print button with `print:hidden`. A revoked or unknown token shows a notice and no QR.
- **Print and navigation.** `@page { size: A4 portrait; margin: 12mm }` plus print color adjust in `globals.css`; sidebar, skip link and main padding are print-hidden or reset; the layout drops to `display: block` in print. The Sidebar is now a client component with `usePathname` and a Capture QR codes item.
- **Record page.** Selects `captureLinkToken`, looks up the label and adds a Capture point row (D-15).
- **Messages.** `captureSheet` in EN, DE, NL, PL (new `messages/nl` and `messages/pl` with only that file; everything else falls back to EN), `captureLinks` in EN and DE, `nav.captureLinks`, `nav.integrations`, `record.capturePoint` in EN and DE office.json.

## Verification

- `pnpm vitest run --project unit tests/unit/office/capture-sheet.test.ts`: 4 passed.
- `pnpm lint`, `pnpm typecheck` clean; `pnpm build` succeeds and lists `/capture-links` and `/capture-links/[token]/print`.
- `pnpm exec playwright test tests/e2e/capture-sheet.spec.ts --project="Pixel 7"`: 3 passed (clerk list and sheet with all four languages, no admin controls, exactly one SVG, QR wider than 400 px, sidebar hidden in print, `page.pdf` has exactly one page; admin creates and revokes, state shows Revoked, public link lookup answers 404, revoked sheet shows a notice; record page shows Capture point E2E dock).
- Regression: `office-review.spec.ts` and `kpi-inbox.spec.ts` (sidebar change): 7 passed.

## Deviations from Plan

**1. [Rule 1 - Test bug] Revoked-sheet assertion selector.** My first e2e draft asserted `svg[viewBox]` count 0 on the revoked page, but lucide icons are SVGs with a viewBox. Replaced with `capture-sheet` and `sheet-qr` test ids. Test-only fix of my own assertion; no weakening.

**2. Comment wording.** The plan's acceptance check says `capture-sheet.ts` must not contain `getTranslations`; the explanatory comment avoids that word.

Otherwise the plan executed as written.

## Known Stubs

None.

## Threat Flags

None. T-02-60 (label only as React text, never in the SVG; 80-char cap enforced by the route and the input), T-02-85 (admin controls rendered only for admins, e2e asserts a clerk sees none) implemented; T-02-62 accepted.

## Notes for later plans

- Plan 14 adds the admin-only Integrations item to the `ITEMS` array in `components/office/Sidebar.tsx` (the `role` prop is already passed from the layout; `nav.integrations` messages exist).
- The seed prints a demo API key and the demo dock URL in the e2e global setup output; those are for the throwaway e2e database only.

## Self-Check: PASSED

Files found: lib/office/capture-sheet.ts, capture-links page, CreateLinkForm, RevokeButton, print page, CaptureSheet, PrintButton, four captureSheet.json files, both captureLinks.json files, unit test, e2e spec. Commits found: 84f8330, be2358f.
