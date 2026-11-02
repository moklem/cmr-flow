---
phase: 01-kernel-and-module-b-walking-skeleton-deployed
plan: 03
subsystem: api
tags: [prisma-7, pg-boss, nextjs-16, multipart-upload, sharp, next-intl, hash-chain, playwright]

requires:
  - phase: 01-02
    provides: Prisma schema with immutability triggers, pure hash chain (hashEvent, verifyChain), failing skeleton e2e
  - phase: 01-01
    provides: lazy prisma/env, getBoss with fromPrisma(tx), next-intl namespace files
provides:
  - Storage interface with bytea implementation (originals never transformed)
  - createCmr write kernel entry (record, exact-bytes files, genesis event, VIEW link, extract job in one tx, idempotent by captureKey)
  - resolveActorRef (pseudonymous ActorProfile via identityKey), loadChainInput/verifyRecord
  - POST /api/internal/captures with upload caps, GET capture-links/{token}, GET files/{token}/{fileId}
  - defineRoute/ApiError uniform error shape
  - Thin capture page /s/{token}, public verify page /v/{token}, legalLabels module with forbidden-phrase test
  - Green walking-skeleton e2e
affects: [01-04, 01-05, 01-06, 01-07, 01-08, 01-09, 01-10, 01-11, 01-12]

tech-stack:
  added: []
  patterns:
    - "lib/cmr/service.ts is the single writer of AuditEvent/CmrVersion/FileRef/Blob and CmrRecord updates (appendEventsTx)"
    - "defineRoute wrapper: zod params/query/JSON body, ApiError to {error:{code,message}}, auth option reserved for 01-09"
    - "Capture body read through readCappedBody so lying or chunked bodies stop at MAX_REQUEST_BYTES"
    - "Status and legal wording only through message keys returned by lib/legal/labels.ts"

key-files:
  created:
    - lib/storage/index.ts
    - lib/storage/postgres.ts
    - lib/cmr/ids.ts
    - lib/cmr/actors.ts
    - lib/cmr/service.ts
    - lib/cmr/chain-loader.ts
    - lib/cmr/share-links.ts
    - lib/api/define-route.ts
    - lib/api/errors.ts
    - lib/uploads/validate.ts
    - lib/legal/labels.ts
    - lib/theme.ts
    - app/api/internal/captures/route.ts
    - app/api/internal/capture-links/[token]/route.ts
    - app/api/internal/files/[token]/[fileId]/route.ts
    - app/(field)/layout.tsx
    - app/(field)/s/[token]/page.tsx
    - app/(field)/s/[token]/CaptureShell.tsx
    - app/(field)/v/[token]/page.tsx
    - components/ui/Button.tsx
    - components/ui/Chip.tsx
    - components/ui/HashValue.tsx
    - messages/en/{field,verify,legal}.json
    - messages/de/{field,verify,legal}.json
    - tests/unit/ids.test.ts
    - tests/unit/legal-labels.test.ts
    - tests/integration/create-cmr.test.ts
    - tests/integration/captures-route.test.ts
  modified:
    - app/layout.tsx
    - docs/PROGRESS.md

key-decisions:
  - "createCmr takes an optional { db } so the 20-way concurrency test can use a 30-connection pool"
  - "Duplicate captureKey race is resolved by inserting the CmrRecord first (unique violation before any blob write) and retrying the transaction up to 3 times on P2002/P2034/23505/40001/40P01"
  - "TOO_MANY_PAGES answers 422; PAGE_TOO_LARGE 413; UNSUPPORTED_MEDIA 415; HASH_MISMATCH 422"
  - "Stored mime comes from magic-byte sniffing plus sharp metadata, never from the client header"
  - "Verify page reuses resolveViewLink with the file route so both treat unknown, expired and revoked tokens identically"

patterns-established:
  - "Pure-ish helper resolveViewLink keeps Date.now out of server components (react-hooks/purity)"
  - "Theme colour literal lives in lib/theme.ts so no raw hex remains in .tsx files"

requirements-completed: [FND-03, FR-B-09, FR-B-01, FR-T-04]

duration: 75min
completed: 2026-11-02
---

# Phase 1 Plan 03: Storage, createCmr kernel, capture endpoint and verify page Summary

**A person opens `/s/{token}`, sends one photo, gets a `CMR-XXXX-XXXX` receipt, and `/v/{token}` re-reads the record from Postgres and shows "Integrity check passed" from a live hash-chain verification; the skeleton e2e is green.**

## Accomplishments

- `createCmr` writes the PAPER/CAPTURED/PROCESSING record, byte-identical `bytea` pages with server-side sha256, a hash-chained `captured` genesis event, a VIEW share link and the `extract` job (`fromPrisma(tx)`) in one transaction. 20 parallel calls with one `captureKey` yield exactly one record (1 created, 19 replays) on a pool of 30; `verifyChain` is valid afterwards.
- Capture endpoint: 411 without Content-Length, 413 pre-check, streamed cap that cancels the reader, 4 pages x 10 MB, magic bytes plus `sharp.metadata()` with a 50 MP limit, client `pageSha256` compared to the server hash (422), 201 on create and 200 on replay. All error bodies are `{ error: { code, message } }`.
- `/s/{token}` is a thin client shell (no Prisma import); `/v/{token}` is SSR with `force-dynamic`, runs `verifyRecord`, and shows label chip, verdict banner, key details, head hash and per-page fingerprints, thumbnails and the tamper note. Every legal and status string comes from `lib/legal/labels.ts` keys; a unit test scans `app`, `lib`, `components`, `messages` for forbidden claims.

## Task Commits

1. Task 1 RED: `64b4f4c` (test) - failing ids and createCmr tests
2. Task 1 GREEN: `91f3f52` (feat) - storage, actors, createCmr, chain loader
3. Task 2 RED: `2c7b480` (test) - failing capture endpoint, capture-link and file route tests
4. Task 2 GREEN: `fb0d3f1` (feat) - capture endpoint, capture-link and file routes
5. Task 3: `9793481` (feat) - capture page, verify page, legalLabels, UI components, messages
6. Progress notes: `96351c3` (docs)

## Deviations from Plan

**1. [Rule 1 - Bug] Empty `update` makes the Prisma upsert race**
- **Found during:** Task 1 (office-actor parallel test failed with a unique violation on `identityKey`)
- **Issue:** `upsert` with `update: {}` is not executed as native `INSERT ... ON CONFLICT`; Prisma falls back to find-then-create.
- **Fix:** `update: { identityKey }` (a no-op write) keeps the native path. Verified by three repeated runs.
- **Files:** lib/cmr/actors.ts. **Commit:** 91f3f52

**2. [Rule 3 - Blocking] react-hooks/purity rejected `Date.now()` in the verify page; `#0F6B63` literal in `app/layout.tsx`**
- **Fix:** extracted `lib/cmr/share-links.ts resolveViewLink` (also used by the file route) and `lib/theme.ts THEME_COLOR` so the acceptance grep for raw hex in `.tsx` returns nothing.
- **Commit:** 9793481

**3. [Rule 1 - Honesty] Network-error copy**
- UI-SPEC copy says photos "are saved on this phone and will be sent later". The offline queue does not exist yet, so that would be false. `field.networkError` says the photos are still on the screen and asks to try again. Replace with the UI-SPEC wording when the offline queue plan lands.

**4. Layout width placement (minor)**
- `app/(field)/layout.tsx` is a plain wrapper; the 480 px column and the "CMR Flow" header live in `CaptureShell`, while `/v` uses 720 px. One layout cannot serve both widths.

**5. Not in scope here (deliberately left for later plans)**
- History section on the verify page, language switcher, QR on the Done screen, quality checks and offline queue, status page (`statusUrl` is returned but `/status/{token}` is built later).

No harness changes were needed; the e2e passed without modifying `tests/e2e/*`.

## Known Stubs

None that block the plan goal. The default actor name ("Driver"/"Fahrer") and a generated device id come from localStorage until the language/name screen arrives in plan 01-06. `statusUrl` points to a page that does not exist yet.

## Threat Flags

None beyond the plan's threat model. T-01-10 to T-01-16 are mitigated as planned: 411 / Content-Length / streamed cap, magic bytes + sharp whitelist + `nosniff`, 32-byte tokens with separate status and view tokens, unique captureKey with replay 200, sha256 comparison, generic invalid-link page without actor names, React escaping only.

## Verification

- `pnpm lint`, `pnpm typecheck`: pass
- `pnpm test` (unit + integration): 10 files, 83 tests pass (includes 6 create-cmr tests, 14 capture-route tests, legal-labels)
- `pnpm test:e2e`: health and skeleton specs both pass (Pixel 7 project) against `next build && next start`
- `grep -rn sharp lib/storage`: nothing; no raw hex in `components` or `app` `.tsx`

## Self-Check: PASSED

- Files exist: lib/cmr/service.ts, lib/storage/index.ts, app/api/internal/captures/route.ts, lib/legal/labels.ts, app/(field)/v/[token]/page.tsx, messages/en/legal.json
- Commits 64b4f4c, 91f3f52, fb0d3f1, 9793481 exist
