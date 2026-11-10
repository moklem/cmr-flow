---
quick_id: 261110-q7a
slug: arrival-at-terminal-qr-workflow
date: 2026-11-10
status: complete
---

# Quick task 261110-q7a: Arrival at terminal, individual QR code per truck visit

## What was built

The driver no longer scans one reusable location code and then picks a workflow. A truck visit now has
its own QR code (an *arrival*: order number, terminal, optional gate). The driver scans it, sees where to
go, and after the CMR is signed taps one big button, "Take a picture", which opens the camera and
continues in the existing capture flow. The order is linked on the server, so matching is automatic;
a clerk still approves every record.

- **Driver page `/a/<token>`**: terminal (4xl bold) and gate on top, order chip, hint text, one 64 px
  high contrast button at the bottom. The button clicks a hidden camera input inside the tap handler, so
  the camera opens with that single tap. The photo then goes through the normal flow (photo check,
  pages and signature tick, send, receipt). No workflow step, no login. First visit on a phone still asks
  for the name once (kept: principle "we record who said they were whom"). Unknown, revoked and expired
  codes show a friendly message. With no signal it says the place could not be loaded and still lets the
  driver take the picture.
- **Back office `/arrivals`** (admin and clerk): form with order number, terminal, optional gate; after
  creation the printable A4 sheet opens (terminal and gate in big type, order, one 110 mm QR code, scan
  line in EN/DE/NL/PL). List with state, picture count, show QR, revoke (two steps). Nav item "Arrivals".
- **API `POST /api/v1/arrivals`** (Bearer key, `auth: 'api'`, zod, OpenAPI, `docs/API.md`): body
  `{dsvOrderId, terminal, gate?, expiresAt?}`, returns `token`, `url`, `qrPngDataUrl`, `orderKnown`. This is
  the documented integration point for the gate system (Cargo Clicks). No real integration exists.
- **Server**: `Arrival` model + `CmrRecord.arrivalToken` (migration `20261110150000_arrival`),
  `x-capture-token` accepts a capture link or an arrival token, `GET /api/internal/arrivals/{token}`
  for the driver page, `applyArrivalHint` in the decision step, status page "take new photos" returns to
  `/a/<token>` for arrival records.

## Decisions (made without asking, per the task brief)

1. **Arrival is written directly, not through the `mutate()` kernel.** Like `CaptureLink` it is a
   capability row, not CMR domain state, and has no audit chain; `createdBy` stores `office:<user>` or
   `api:<key name>`. Records keep the token as plain text (no FK), so revoke only sets `revokedAt`.
2. **Moment is always `DELIVERY_POD`.** The CMR is signed by the receiver on arrival at the terminal and
   that signed document is the proof of delivery. `TERMINAL_ARRIVAL` does not count as delivery proof
   (`isDeliveryProof`), which would defeat the point. A terminal that only forwards the goods is not modelled.
3. **Order pre-link = a hint that loses against the document.** The decision step looks the arrival's
   order up like a printed reference; if the document alone is SUGGESTED or UNMATCHED the arrival's
   order is used (MATCHED, score 1, `exactRef: false`), so order comparison still runs and a clerk still
   approves. A MATCHED result that names another order is kept. A conflict between the two is not flagged
   separately (kept simple). Unknown order numbers (`orderKnown: false`) link nothing and stay ORDER_UNMATCHED.
4. **Server decides the order.** For an arrival the phone's `orderHint` is ignored; the record stores
   `meta.arrival {dsvOrderId, terminal, gate}` (never the token) and `meta.orderHint = dsvOrderId`.
5. **Camera in one tap**: the file input lives on the arrival page and is clicked in the tap handler
   (user activation is guaranteed). The photo is handed to `PagesStep` via `initialFile` and processed
   once exactly as if picked there. Alternative (navigating to the capture route and clicking there)
   would depend on transient user activation, which iOS Safari handles badly.
6. **`CaptureShell` reused in "arrival mode"** (prop), not copied: no moment step, no capture-link
   check, moment fixed, Type crumb hidden, "Scan next CMR" goes straight back to taking a photo.
7. **No expiry field in the office form**; the API accepts `expiresAt` (must be in the future, else 422
   `EXPIRY_IN_PAST`). Default: valid until revoked, because an offline upload may be sent hours later.
8. **Office creation redirects to the print sheet** instead of an inline QR, so the QR is rendered
   server-side like the existing capture sheet. The sheet warns when the order number is unknown.
9. **Language**: new namespaces `arrival` (driver; en, de, nl, pl) and `arrivals` (office; en, de, falling
   back to en elsewhere like the other office namespaces). Strings reuse `captureSheet.step1` for the
   four-language scan line on the sheet.

## Left as it was

`/capture-links` (admin create/revoke, A4 sheet), `/s/<token>`, its workflow choice and the capture
endpoint behaviour for capture links are unchanged and covered by their existing tests (re-run green).
Only the sidebar gained an "Arrivals" item above it. The nav text and docs now lead with arrivals.

## Files

New: `lib/arrivals/{schema,logic,qr}.ts`, `lib/office/arrivals.ts`,
`app/api/v1/arrivals/route.ts`, `app/api/internal/arrivals/[token]/route.ts`,
`app/api/internal/office/arrivals/route.ts`, `.../[token]/revoke/route.ts`,
`app/(field)/a/[token]/{page,ArrivalShell}.tsx`,
`app/(office)/arrivals/{page,CreateArrivalForm,RevokeArrivalButton}.tsx`, `.../[token]/print/page.tsx`,
`components/office/ArrivalSheet.tsx`, `messages/{en,de,nl,pl}/arrival.json`,
`messages/{en,de}/arrivals.json`, `prisma/migrations/20261110150000_arrival/migration.sql`,
tests: `tests/unit/arrivals/logic.test.ts`, `tests/unit/validation/arrival-hint.test.ts`,
`tests/integration/arrivals.test.ts`, `tests/e2e/arrival-capture.spec.ts`.

Changed: `prisma/schema.prisma`, `lib/cmr/{service,decide,capture-status}.ts`,
`lib/validation/match.ts`, `lib/api/v1/serialize.ts`, `lib/api/v1/spec/{registry,paths}.ts`,
`app/api/internal/captures/route.ts`, `app/(field)/s/[token]/CaptureShell.tsx`,
`components/field/{PagesStep,Breadcrumbs}.tsx`, `components/office/Sidebar.tsx`,
`messages/{en,de}/office.json`, `docs/{API,SPEC,PROGRESS}.md`.

## Verification (2026-11-10, run sequentially)

- `pnpm lint`: clean. `pnpm typecheck`: clean.
- `pnpm exec vitest run` (unit + integration, one worker per file, shared test DB): 1157 tests passed
  (new: `tests/unit/arrivals/logic.test.ts`, `tests/unit/validation/arrival-hint.test.ts`,
  `tests/integration/arrivals.test.ts` with 10 cases for the API route, office create/revoke, public lookup,
  capture with an arrival token incl. order link after mock extraction, revoked/expired, capture links still working).
- `pnpm exec playwright test` (full suite, Pixel 7, own build + start on port 3100): 64 passed, incl. the 5 new
  `tests/e2e/arrival-capture.spec.ts` cases (driver page: terminal on top, 64 px button, tap opens the file chooser,
  no workflow step, photo check, send, receipt, record linked to the order; DE and no gate; invalid code message;
  clerk creates/prints/revokes in the office).

## Not verified

- The camera on a real phone (the e2e opens the file chooser, it cannot show a real camera; iOS Safari
  behaviour of the tap-opens-camera input is by design but untested on a device).
- Scanning a printed QR code with a real phone camera at the printed size (the sheet uses the same 110 mm
  size as the existing capture sheet).
- Visual check of the new screens by the user.
