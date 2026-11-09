---
phase: 01-kernel-and-module-b-walking-skeleton-deployed
reviewed: 2026-11-09T00:00:00Z
depth: standard
files_reviewed: 74
files_reviewed_list:
  - app/api/health/route.ts
  - app/api/internal/capture-links/[token]/route.ts
  - app/api/internal/captures/[statusToken]/route.ts
  - app/api/internal/captures/route.ts
  - app/api/internal/driver-contact/route.ts
  - app/api/internal/files/[token]/[fileId]/route.ts
  - app/api/internal/locale/route.ts
  - app/api/internal/office/cmrs/[id]/approve/route.ts
  - app/api/internal/office/cmrs/[id]/edit/route.ts
  - app/api/internal/office/cmrs/[id]/order/route.ts
  - app/api/internal/office/cmrs/[id]/reject/route.ts
  - app/api/internal/office/files/[fileId]/route.ts
  - app/api/internal/office/login/route.ts
  - app/api/internal/office/logout/route.ts
  - app/api/internal/office/orders/route.ts
  - instrumentation.ts
  - lib/api/define-route.ts
  - lib/api/errors.ts
  - lib/api/rate-limit.ts
  - lib/audit/canonical.ts
  - lib/audit/chain.ts
  - lib/audit/hash.ts
  - lib/audit/types.ts
  - lib/auth/csrf.ts
  - lib/auth/dal.ts
  - lib/auth/guard.ts
  - lib/auth/login-throttle.ts
  - lib/auth/scrypt.ts
  - lib/auth/session.ts
  - lib/client/contact.ts
  - lib/client/queue.ts
  - lib/client/upload.ts
  - lib/cmr/actors.ts
  - lib/cmr/attestation.ts
  - lib/cmr/capture-status.ts
  - lib/cmr/chain-loader.ts
  - lib/cmr/decide.ts
  - lib/cmr/diff.ts
  - lib/cmr/edits.ts
  - lib/cmr/fields.ts
  - lib/cmr/history.ts
  - lib/cmr/ids.ts
  - lib/cmr/kernel-types.ts
  - lib/cmr/office-edit.ts
  - lib/cmr/order-search.ts
  - lib/cmr/review.ts
  - lib/cmr/schema.ts
  - lib/cmr/service.ts
  - lib/cmr/share-links.ts
  - lib/cmr/versions.ts
  - lib/cmr/wire.ts
  - lib/contact/normalize.ts
  - lib/jobs/boss.ts
  - lib/jobs/handlers/contact-purge.ts
  - lib/jobs/handlers/extract.ts
  - lib/jobs/handlers/sweep.ts
  - lib/jobs/queues.ts
  - lib/jobs/start.ts
  - lib/office/driver-contact.ts
  - lib/office/inbox-query.ts
  - lib/storage/index.ts
  - lib/storage/postgres.ts
  - lib/uploads/validate.ts
  - lib/validation/compare.ts
  - lib/validation/evaluate.ts
  - lib/validation/match.ts
  - lib/validation/rules.ts
  - prisma/migrations/20261102183948_immutability/migration.sql
  - prisma/migrations/20261104125709_driver_contact/migration.sql
findings:
  critical: 2
  warning: 8
  info: 9
  total: 19
status: issues_found
---

# Phase 1: Code Review Report

**Reviewed:** 2026-11-09
**Depth:** standard
**Files Reviewed:** 74
**Status:** issues_found

## Summary

The write kernel is mostly sound. `mutate()` takes a `FOR UPDATE` row lock and reads the record after it, so the chain cannot fork. The idempotency check runs under the lock. The approval guard is in the kernel. `at` is generated once, hashed and stored as the same string. Office routes all go through `defineRoute` with `csrf: true`, and session checks run in the handler. I found no path that writes the driver contact into the audit log, a version, a webhook, the status document or the inbox query. The contact is only read by `lib/office/driver-contact.ts`, and that is only imported by the auth-gated office page.

The serious problems are:

1. Chain verification can report "valid" after tail truncation or after deleted or rewritten versions and files.
2. A record that a clerk already approved can be edited afterwards and stays APPROVED, with no re-review and no new webhook.
3. Several protections that look like security controls (login throttle, contact limiter, capture endpoint) are bypassable, or run after the expensive work.

## Structural Findings (fallow)

Not provided for this review.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01: verifyChain / verifyRecord cannot detect truncation, or deletion or rewrite of versions and files

**File:** `lib/audit/chain.ts:16-92`, `lib/cmr/chain-loader.ts:10-52`
**Issue:** `verifyChain` only proves that the rows it is given are internally consistent. It never ties them to anything outside themselves.
- The chain head is never compared with `CmrRecord.headSeq` / `headHash`. `loadChainInput` does not even load the record. If the last N events are deleted (the immutability triggers can be disabled, which is the threat model of a hash chain), the remaining prefix is a valid chain. The result is `valid: true`, and `entries` is merely smaller. A record with all events deleted also returns `valid: true` with `headHash: null`.
- Versions are verified only against themselves (`sha256(canonical) === dataHash`, `canonicalJson(data) === canonical`). Nothing checks them against the `version: {versionNo, dataHash}` fingerprint that `mutate()` puts into the first event payload (`service.ts:389-396`). Anyone who rewrites version data, canonical and dataHash together, or deletes a version row, passes `versionsValid`. Version numbers are not checked for being contiguous 1..N either.
- Files are verified only against their own `FileRef.sha256`. The `captured` event payload carries `pages[].sha256` (`service.ts:201-214`), but it is never compared. A replaced blob with a rewritten `FileRef.sha256`, or a deleted `FileRef` row, passes `filesValid`.

This undermines principle 2 ("the original image is never altered", "audit log is hash-chained") and the tamper demo's claim, because the "valid" verdict is shown to the public on `/v/[token]` and in the Audit tab.

**Fix:** Pass the record's head and cross-check the chain-anchored data.
```ts
// chain-loader.ts: also load { headSeq, headHash } from CmrRecord and pass them in
// chain.ts additions
if (input.head && (events.length !== input.head.seq || (events.at(-1)?.hash ?? GENESIS) !== input.head.hash)) {
  problems.push('chain head does not match the record head (events missing or appended)');
  brokenAtSeq ??= events.length + 1;
}
// every event payload.version {versionNo, dataHash} must match a version row, and every version row
// must be referenced by exactly one event; versionNo must be 1..N contiguous
// every captured.payload.pages[] {page, sha256} must match a FileRef (ORIGINAL_PAGE) and vice versa
```
The head can also be re-anchored outside the table, for example by including `headHash` in the daily export or in webhook payloads, because `CmrRecord` is itself mutable.

### CR-02: A clerk's approval is sticky across later edits, so approved data can change with no re-review, no event and no webhook

**File:** `lib/cmr/decide.ts:221-240`, `lib/cmr/office-edit.ts:94-124`
**Issue:** When `record.decidedBy === 'office'`, `decideInTx` leaves `reviewStatus`, `decidedBy` and `decidedAt` untouched but still recomputes `flags` and `flagCodes`. `editFields` and `linkOrder` are allowed on APPROVED records, since `currentData` only rejects PROCESSING and NONE. Consequences:
- After approval a clerk can change consignee, weights, order link or box-24 fields. A new version is written, but the record stays APPROVED and no `cmr.approved`-style event is emitted. The previously delivered `cmr.approved` webhook now refers to data that no longer exists. Invoicing and subcontractor payment are triggered by this approval, so downstream systems act on stale data.
- `approveRecord` refuses to approve while a blocking flag is present (`review.ts:61`). The same edit that introduces a block flag (for example clearing `consigneeReceipt.present` so that `POD_INCOMPLETE` appears) leaves the record APPROVED with a block flag. The invariant "approved implies no block flag" holds only at click time.
- A REJECTED record that is corrected stays REJECTED, and only a second explicit approve (which is allowed from REJECTED) changes that. This is probably intended, but it is undocumented.

**Fix:** After an edit or link on an APPROVED record, choose one explicit behavior and implement it in `decideInTx`. The safest is to return the record to NEEDS_REVIEW (clear `decidedBy` and `decidedAt`), append a `flag_added` or `reopened` event, and emit `cmr.needs_review`. The alternative is to refuse edits on APPROVED records with 409 until a clerk reopens them explicitly. At minimum, if any block flag exists after re-evaluation, never keep APPROVED.
```ts
const keepsDecision = record.decidedBy === 'office' && !(record.reviewStatus === 'APPROVED' && (dataChanged || hasBlock(projection.flagCodes)));
```

## Warnings

### WR-01: Unauthenticated capture upload buffers and parses up to ~41 MB before the capture token is checked; no rate limit

**File:** `app/api/internal/captures/route.ts:57-114`
**Issue:** The order of work is: Content-Length check, then `readCappedBody` (the whole body into memory, up to `MAX_REQUEST_BYTES` of about 41 MB), then `formData()`, then zod, and only then `prisma.captureLink.findUnique` (line 111). Any anonymous client can make the 512 MB instance allocate roughly 80 MB per request (the chunk list plus the merged copy plus the parsed form) with no token and no rate limit. `rate-limit.ts:1-3` itself states that only the contact endpoint has a limiter. The `capture-links/[token]` GET and the status GET have no limiter either.
**Fix:** Cheap checks first. Require `captureToken` in a header (or in the query string), validate it against `CaptureLink` before reading the body, and add `createRateLimiter` keyed on the IP (and the token) to `captures` and `capture-links`. Also stream-parse, or lower the cap until the token is known.

### WR-02: Login throttle and contact limiter trust a client-controlled `x-forwarded-for` and share an "unknown" bucket

**File:** `lib/auth/login-throttle.ts:50-55`, `lib/api/rate-limit.ts:57-61`, `app/api/internal/driver-contact/route.ts:23`, `app/api/internal/office/login/route.ts:20-33`
**Issue:**
- Both `clientIp` helpers take the first hop of `x-forwarded-for`. Behind Render's proxy the first entry is whatever the client sent, and the proxy appends the real address. An attacker rotates the header and gets a fresh bucket on every request, so the 5-failures-per-10-minutes login throttle is bypassable for password guessing.
- With no header, `login-throttle` falls back to the shared key `'unknown'`. Five bad logins from anyone lock out every such client. The driver-contact route does the same with `?? 'unknown'`.
- The contact limiter key contains the client-chosen `body.deviceId`, so varying it also resets the limit. Flooding distinct keys also evicts real keys from the 10k-entry map.
- `loginThrottle.check` runs before the awaited scrypt and `fail` after it. N parallel requests all pass `check` before any of them records a failure, so the effective limit is above 5.
- The same spoofed value is stored as `ActorProfile.ip` (`captures/route.ts:139`).

**Fix:** Use the last-but-trusted hop (`xff.split(',').at(-1)` for one proxy, or the number of trusted hops from env). Key the login throttle additionally on the lowercased username. Do not put `deviceId` into the limiter key (use IP and statusToken). Count the attempt in `check` (reserve before verifying and release on success). Keep a single `clientIp` implementation in `lib/api/`.

### WR-03: A permanently failing extraction is re-enqueued every 2 minutes forever, which gives unbounded model spend

**File:** `lib/jobs/handlers/sweep.ts:26-33`, `lib/jobs/queues.ts:19`, `lib/jobs/handlers/extract.ts:22-33`
**Issue:** `failExtraction` runs only when the handler catches a thrown error on the last attempt. Several outcomes never reach it. One is a job that exceeds `expireInSeconds: 90` (pg-boss marks it expired and failed, and the handler never completes). Another is a worker crash. A third is a hung model call beyond the abort. In those cases the record stays `PROCESSING`. `sweepStuck` selects every `PROCESSING` record older than 2 minutes with no attempt counter, and re-sends it (new `singletonSeconds` window every 120 s). The result is one paid vision call per record per few minutes until someone intervenes. The sweeper also re-enqueues records that are legitimately still running.
**Fix:** Count sweeps (a column or the `meta.sweeps` value). After 3 re-enqueues, call `failExtraction(cmrId, 'stuck')` through the kernel so the record becomes EXTRACTION_FAILED. Skip records whose job is still active, and make sure the model call has a timeout shorter than the 90 s job expiry.

### WR-04: The driver's typed name is written into the hash-chained `captured` payload and `CmrRecord.meta`, which defeats the "redaction without touching hashed data" design

**File:** `lib/cmr/service.ts:156,174-180,205-214`, `lib/cmr/history.ts:27-62`
**Issue:** The actor is pseudonymised on purpose (`ChainActor = {ref, kind}`, names in `ActorProfile.label` so that `redactedAt` can remove them). `createCmr` then adds `attestation.actorName = input.actor.label` (the same typed name) to the `captured` event payload, which is immutable and hashed, and to `CmrRecord.meta`. `meta.fileNames` (client file names) is stored too. After a redaction or erasure request, `ActorProfile.label` can be wiped, but the name stays in the append-only chain and cannot be removed without breaking `verifyChain`. This is the same class of problem that the driver-contact design tries to avoid.
**Fix:** Do not copy the name into hashed data. The attestation already links to the actor through `actor.ref`, so store only `{qualityOk, signed, moment, at}`. Display the name from `ActorProfile` at read time (`readAttestation` / `storedAttestationSchema` currently require `actorName`, so make it optional and resolve it from the profile). Drop `fileNames` from `meta`, or hash them.

### WR-05: Unhandled-error logging can write personal data (the driver contact, and any Prisma query arguments) to the logs

**File:** `lib/api/errors.ts:36-38`, `lib/log.ts:4-16`, `app/api/internal/driver-contact/route.ts:51-56`
**Issue:** `errorResponse` logs `log.error({ err }, 'unhandled route error')`. pino serializes `err.message` and `err.stack`, and Prisma error messages include the failing invocation with its arguments. A failing `driverContact.upsert` would therefore put the contact value in the message (also `value`, `deviceId`). `redact.paths` covers only `req.headers.*`, `*.base64`, `*.bytes` and `*.password`. The route comment promises "not logged". I could not confirm that Prisma 7 includes data args in every error class, so this needs a test with a forced failure. It is a real risk for validation errors and for a unique-constraint race.
**Fix:** Log only a sanitized shape for unknown errors, for example `{ name, code, message: message.split('\n')[0] }` and never `err` itself when it is a Prisma error. Alternatively wrap the contact write in try/catch that rethrows a fresh `Error('driver contact write failed')`. Add a unit test that forces an upsert failure and greps the log output for the value.

### WR-06: Every `mutate()` and `createCmr()` boots pg-boss first, so office approve, reject and edit fail whenever pg-boss cannot start

**File:** `lib/cmr/service.ts:143,287`
**Issue:** `const boss = await getBoss()` runs before the transaction on every `mutate()` call, even when the plan has no `jobs` (approve, reject and edit never enqueue anything). If `boss.start()` fails (schema migration hiccup, pool exhausted, `max: 5`), `getBoss()` rejects and the clerk cannot approve or edit although the database is healthy. `createCmr` needs it for `send`, but `mutate` does not.
**Fix:** Resolve pg-boss lazily only when needed. Add an option such as `opts.needsQueue` (extract pipeline passes `true`), or `await getBoss()` inside the transaction callback only when `plan.jobs?.length` is non-zero (the boss does not hold the DB tx connection, because `fromPrisma(tx)` uses the supplied tx).

### WR-07: Exact-reference candidate lookup uses a different normalisation than the matcher

**File:** `lib/cmr/decide.ts:90-99` versus `lib/validation/match.ts:216-229`
**Issue:** The candidate query adds `{ dsvOrderId: { equals: printed, mode: 'insensitive' } }` with the cut but otherwise raw text, while `matchOrder` compares `compact(o.dsvOrderId) === compact(printed)` (letters and digits only). The documented rule is "exact reference first, any date". If the CMR prints `DSV 100001` or `DSV-100001` and the order is `DSV100001` (or the reverse), the SQL equality does not return the order. When its pickup date is outside the ±10 day window it never reaches `matchOrder`, and the exact-ref MATCHED is silently lost (it becomes UNMATCHED or SUGGESTED). `toOrderLike` and the order search are unaffected, so the two paths disagree.
**Fix:** Select candidates with the same normalisation, for example `$queryRaw` on `regexp_replace(upper("dsvOrderId"), '[^A-Z0-9]', '', 'g') = ${compact(printed)}`, or store a `dsvOrderIdCompact` column and query on it.

### WR-08: A publicly known fallback session secret is used whenever `NODE_ENV` is not exactly `production`

**File:** `lib/auth/session.ts:17-22`, `lib/env.ts:24,65-73`
**Issue:** `secretBytes` signs and verifies with the hard-coded `DEV_SECRET` (it is in the repo) when `SESSION_SECRET` is unset and `NODE_ENV !== 'production'`. `NODE_ENV` defaults to `'development'` in the env schema. Any deployed instance that is started without `NODE_ENV=production` and without `SESSION_SECRET` (a staging service, a misconfigured Render service, `next dev` behind a tunnel as the stack notes suggest for phone testing) accepts a forged `{role:'admin'}` JWT. The production guard in `lib/env.ts` does not run in that case.
**Fix:** Allow the fallback only for `test` (or an explicit `ALLOW_DEV_SECRET=1`), and require `SESSION_SECRET` for `development` when `APP_BASE_URL` is not localhost. Alternatively generate a random secret per process in development, which costs only a re-login after a restart.

## Info

### IN-01: Names of field users and office users are shown to anyone holding a VIEW token

**File:** `lib/cmr/history.ts:27-62`, `lib/cmr/versions.ts:21-47`
**Issue:** The doc comment says the list is for the "public verify page". `name` is the typed driver name and the office username. The VIEW token is created for 365 days, is returned by the status document and is meant to be shared by QR. Device IDs and IPs are correctly omitted. Decide whether names must be public. If the answer is no, show only the role on the public page and show names in the office only.
**Fix:** Pass an `includeNames` flag, false for `/v/[token]`.

### IN-02: `actorIdentityKey` joins fields with an unescaped `|`

**File:** `lib/cmr/actors.ts:14-16`
**Issue:** `deviceId='a', label='b|c'` and `deviceId='a|b', label='c'` produce the same key, so a field user (both values are client-controlled, max 80 chars) can map onto another actor's `ActorProfile` and have events attributed to it. It also decides the contact binding in `driver-contact/route.ts:45-46`, which reads `profile.deviceId`.
**Fix:** `sha256Hex(JSON.stringify([kind, deviceId ?? '', label ?? '']))`. This changes existing keys, so migrate or version the key (`v2:` prefix).

### IN-03: `lastUsedAt` is refreshed for any client-supplied `deviceId`

**File:** `app/api/internal/captures/route.ts:156-163`
**Issue:** Anyone who holds a capture link can create a record with another device's id and keep that device's `DriverContact` alive past the retention period (`updateMany where deviceId`). They need to know the id (a random one is not guessable), so the impact is low, but the retention guarantee is then not enforced by the server.
**Fix:** Refresh only when the capture's own status token has already proven the device (as the contact endpoint does), or bump `lastUsedAt` inside the contact endpoint only.

### IN-04: The status document hands the capture-link token to every status-token holder

**File:** `lib/cmr/capture-status.ts:80`
**Issue:** `rescanUrl` embeds `captureLinkToken`. The status link is something a driver may forward (to dispatch, to the consignee), and the capture token then lets the recipient upload CMRs on that haulier's link. Acceptable for a per-haulier link, but `/status/{token}` should not leak a longer-lived credential.
**Fix:** Return the rescan target as a relative route that the client resolves from its own queue (it already stores `captureToken`), or leave the token out.

### IN-05: Small kernel robustness issues

**File:** `lib/cmr/service.ts:105-110`, `lib/audit/canonical.ts:9-11`
**Issue:**
- `isRetryable` also matches any error whose message merely contains `23505`, `40001` or `40P01`, so unrelated errors are retried up to three times.
- `toPlainJson(undefined)` (for example an event with an undefined `payload`) throws `SyntaxError: "undefined" is not valid JSON` from deep inside the transaction.
**Fix:** Match on `code` only (drop the message regex, or require a `PrismaClientKnownRequestError`/`DatabaseError` instance). Make `toPlainJson` return `null` for `undefined`, or assert in `appendEventsTx`.

### IN-06: Sessions are stateless and cannot be revoked; logout only clears the browser cookie

**File:** `lib/auth/session.ts:4-8,37-52`, `app/api/internal/office/logout/route.ts`
**Issue:** The file header documents that a removed user keeps access for up to 8 hours. Logout does not invalidate a stolen cookie either. This is accepted for a prototype, but a `tokenVersion` or `sessionsValidAfter` column on `OfficeUser` and one DB lookup in `requireOfficeUser` would close it cheaply.
**Fix:** Optional. Add `jti`/`iat` revocation check against `OfficeUser.sessionsValidAfter`.

### IN-07: Minor hygiene

**File:** `app/api/health/route.ts:21-22`, `app/api/internal/locale/route.ts:12-16`, `lib/auth/login-throttle.ts:51`, `lib/api/rate-limit.ts:58`
**Issue:** The public health endpoint reveals `EXTRACTION_MODE` and worker state. The locale cookie is set without `Secure`. Two diverging `clientIp` functions exist with different return types (`string` vs `string | undefined`).
**Fix:** Drop `mode`/`workers` from the unauthenticated response (or gate them). Set `secure: env.NODE_ENV === 'production'` on the cookie. Keep one `clientIp`.

### IN-08: Client treats `HASH_MISMATCH` and other 4xx from a flaky link as final

**File:** `lib/client/upload.ts:13-19`
**Issue:** `classifyResponse` marks every non-408/429 4xx as `rejected`. `422 HASH_MISMATCH` ("altered in transit") is typically a transient corruption on a bad connection, and a retry with the same bytes would succeed. The driver is left with a rejected capture and must retake photos.
**Fix:** Treat `code === 'HASH_MISMATCH'` as `retry` (limited attempts) before giving up.

### IN-09: Contact purge leaves linked identifiers behind, and the contact is stored in clear text

**File:** `lib/jobs/handlers/contact-purge.ts:19-22`, `prisma/migrations/20261104125709_driver_contact/migration.sql`
**Issue:** The retention job deletes `DriverContact`, but `ActorProfile.deviceId`, `ip` and `label` for the same person stay indefinitely. Combined with the chain payload (WR-04), the pseudonym is not really erased. `DriverContact.value` is plaintext at rest and there is no index on `lastUsedAt` (the purge filters on both columns). Fine for a prototype if `docs/PRIVACY.md` says so.
**Fix:** Redact (set `redactedAt`, null `label`/`deviceId`/`ip`) or delete the matching `ActorProfile` fields in the same job, and document it.

---

_Reviewed: 2026-11-09_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
