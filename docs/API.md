# CMR Flow REST API and webhooks (integrator guide)

This guide is enough to integrate a system with CMR Flow. The machine-readable contract is the
OpenAPI 3.1 document at `/api/v1/openapi.json`; the same contract is browsable and try-able at
`/api-docs`. Both are public (no key needed to read them).

Wording used by this project: a scanned paper CMR is a **verified digital copy**. A CMR created in
the app is a **digital CMR (eCMR-ready)**. Route check output is **advisory**, not legal advice.
CMR Flow makes no claim of eFTI platform certification.

## 1. Overview and base URL

- Base URL: `<APP_BASE_URL>/api/v1`, for example `https://cmr-flow.onrender.com/api/v1` (hosted demo)
  or `http://localhost:3000/api/v1` (local).
- JSON in, JSON out (`Content-Type: application/json`), UTF-8. Timestamps are ISO 8601 with offset.
- Records are identified by the opaque `id` of a record (`cmrId` in webhooks) and orders by
  `dsvOrderId`. The filter on the record list is named `dsvOrderId` everywhere.
- No real personal data is delivered by the API: payloads are allow-lists (see section 9).

## 2. Authentication

Send a Bearer key on every call:

```
Authorization: Bearer cmr_...
```

- Keys start with `cmr_`. An administrator creates and revokes them on the **Integrations** page of
  the back office (`/admin/integrations`). The plaintext is **shown once**, at creation. Only a
  sha256 hash and an 8-character prefix are stored, so a lost key cannot be recovered: create a new
  one and revoke the old one. Revocation takes effect immediately.
- A missing, malformed, unknown or revoked key always gives the same answer: `401 UNAUTHENTICATED`
  with `WWW-Authenticate: Bearer`.
- The office session cookie is never accepted on `/api/v1`.
- **Rate limit:** 120 requests per minute per key. Beyond it the API answers `429 RATE_LIMITED` with a
  `Retry-After` header (seconds). Repeated failed authentication from one address is limited too.
  The limiter is held in the memory of the single running instance.
- There are no scopes in this version: every key may read, approve, reject, upsert orders and manage
  webhook subscriptions. Treat a key like a password.
- The seeded demo environment has a demo key whose plaintext comes from the `SEED_API_KEY`
  environment setting (see `docs/DEPLOY.md`).

## 3. Errors

Every error has the same shape:

```json
{ "error": { "code": "NOT_FOUND", "message": "Record not found", "details": null } }
```

`details` is optional. Codes:

| Code | HTTP | Meaning |
| --- | --- | --- |
| `UNAUTHENTICATED` | 401 | No valid API key. |
| `FORBIDDEN` | 403 | The credential is valid but not allowed to do this. |
| `VALIDATION_ERROR` | 400 | Body, query or path parameter failed validation; `details` lists the problems. |
| `NOT_FOUND` | 404 | Unknown record, file or webhook id. |
| `ORDER_NOT_FOUND` | 404 | Unknown `dsvOrderId`. |
| `NOT_REVIEWABLE` | 409 | The record is still processing and cannot be approved or rejected yet. |
| `BLOCKING_FLAGS` | 422 | Approval refused: the record carries a blocking flag. Same rule as for a clerk. |
| `REASON_REQUIRED` | 422 | A required reason is missing in the back office (rejection). The transit override takes an optional reason (up to 200 characters, `REASON_TOO_LONG` above that). On `/api/v1`, a missing or too short rejection reason is refused earlier as `VALIDATION_ERROR`. |
| `UNKNOWN_COUNTRY` | 422 | A country code is not a known ISO 3166-1 alpha-2 code. |
| `URL_NOT_ALLOWED` | 422 | Webhook target refused (not public https, private range, localhost). `message` says why. |
| `LIMIT_REACHED` | 422 | A cap was reached (for example 20 active webhook subscriptions). |
| `RATE_LIMITED` | 429 | Too many requests; wait `Retry-After` seconds. |
| `NOT_IMPLEMENTED` | 501 | Planned endpoint (see section 4). `details.plannedPhase` says when. |

## 4. Endpoints

| Method | Path | Purpose | Status |
| --- | --- | --- | --- |
| GET | `/orders/{dsvOrderId}` | Read an order with `podStatus` and linked `cmrIds` | live |
| POST | `/orders` | Create or update an order (upsert by `dsvOrderId`, 201 new, 200 updated, full replace) | live |
| GET | `/cmrs` | Changes feed of records (section 5) | live |
| POST | `/cmrs` | Create a digital CMR (eCMR-ready) from an order | planned, answers 501 `NOT_IMPLEMENTED` until Phase 4 (Module A) |
| GET | `/cmrs/{id}` | One record: fields, flags, `routeCheck`, hashes, files | live |
| GET | `/cmrs/{id}/versions` | Version history, oldest first | live |
| GET | `/cmrs/{id}/events` | Hash-chained audit events, oldest first | live |
| GET | `/cmrs/{id}/verify` | Re-check the integrity of the record (`valid`, per-check results) | live |
| GET | `/cmrs/{id}/files/{fileId}` | Download a stored file (original photo page, signature, ...) | live |
| GET | `/cmrs/{id}/pdf` | PDF of a digital CMR | planned, answers 501 `NOT_IMPLEMENTED` until Phase 4 (Module A) |
| POST | `/cmrs/{id}/approve` | Approve a record, same rules as a clerk (optional body `{note}`) | live |
| POST | `/cmrs/{id}/reject` | Reject a record, body `{reason}` (3 to 500 characters) | live |
| POST | `/arrivals` | Create the individual QR code of one truck visit (arrival at a terminal) for the gate system | live |
| POST | `/route-check` | Stateless route check (section 7) | live |
| POST | `/webhooks` | Register a webhook subscription | live |
| GET | `/webhooks` | List subscriptions (never the secret) | live |
| DELETE | `/webhooks/{id}` | Delete a subscription | live |

API approvals and rejections run through the same path and rules as a clerk. Blocking flags still
refuse approval. The audit event records the key **name** as actor with kind `api_client`.
Approving an already approved record is a no-op that returns 200.

### Arrival at a terminal: the gate system integration point

When a truck arrives at a terminal, the gate system (for example the yard system "Cargo Clicks") tells
the driver which terminal and gate to go to. `POST /arrivals` is the place where that system plugs in:
there is no other connection to it. Call it once per truck visit with the order number and the place
the driver must go to, and show the returned QR code (or send the `url`) to the driver.

```
POST /api/v1/arrivals
Authorization: Bearer cmr_...
Content-Type: application/json

{ "dsvOrderId": "DSV-RD-2026-100002", "terminal": "Terminal Nord", "gate": "14" }
```

- `dsvOrderId` (3 to 64 letters, digits, `.`, `_`, `-`) and `terminal` (1 to 80 characters) are required.
  `gate` (up to 20 characters) and `expiresAt` (ISO 8601, must be in the future) are optional. Without
  `expiresAt` the code expires after `ARRIVAL_LINK_DAYS` (default 7) days; a clerk can revoke it earlier in the back office (`Arrivals` page).
- `201` returns `token`, `url` (the driver link, `<APP_BASE_URL>/a/<token>`), `qrPngDataUrl` (the QR code
  of `url` as a `data:image/png;base64,...` URL), the stored fields, `createdAt` and `orderKnown`.
  `orderKnown` is `false` when no order with that number exists yet (send it with `POST /orders`
  first); the code still works and a clerk matches the picture by hand.
- Each call creates a new individual code. The token is unguessable and acts as the credential of the
  driver page, so do not log it or show it to anyone except the driver of that visit.
- What the driver sees: the terminal and gate at the top and one button, "Take a picture". After the
  CMR is signed the driver taps it, the camera opens, and the picture is read, checked against the
  order and put in the review queue, already linked to the order of the arrival. If the document
  itself names another order, the document wins. The arrival's order link never approves a record
  automatically: a clerk approves it (SPEC 24.15).
- Errors: `401` without a valid key, `400` for a body that does not match, `422 EXPIRY_IN_PAST` when
  `expiresAt` is not in the future.

## 5. Pagination: `GET /cmrs` is a changes feed

Records come back ordered by `(updatedAt asc, id asc)`, which makes the list usable as a feed of
changes:

- Query parameters: `limit` (1 to 100, default 50), `cursor`, `since` (ISO 8601), and the filters
  `status` (`NONE`, `PROCESSING`, `NEEDS_REVIEW`, `APPROVED`, `REJECTED`), `flag`, `origin`
  (`PAPER`, `DIGITAL`) and `dsvOrderId`.
- The response is `{ items: [...], nextCursor: string | null }`. `cursor` is **opaque**: do not
  parse it, pass `nextCursor` back as `cursor`. `nextCursor` is `null` when nothing more is available.
- **Poll with a small overlap.** `updatedAt` only moves on writes made by the app, and a write
  that is still committing can become visible after you read past it. Start each poll with `since`
  a few minutes before the start of your last successful poll, and **deduplicate on `id`**
  (keeping the item with the latest `updatedAt`).
- For immediate reaction use webhooks (section 8) and keep the feed as the safety net.

## 6. Orders and proof-of-delivery status

An order carries `podStatus`:

| Value | Meaning |
| --- | --- |
| `NONE` | No delivery proof (box 24) has been captured for this order. |
| `CAPTURED` | A delivery proof exists but nobody (clerk or system) has approved it yet. |
| `APPROVED` | A delivery proof without blocking flags was approved, by a clerk or automatically by the system (the order match was at least 0.80 and no hard-stop flag was set, SPEC 24.15). The webhook `cmr.approved` and the record's `decidedBy` (`office` or `system`) tell which. Only this value should trigger invoicing and subcontractor payment. |

Only a record whose capture moment is a **delivery proof** moves the status. A pickup or terminal
arrival capture, even when approved, never sets `APPROVED`, because the signed consignee receipt is
the document that triggers invoicing. `POST /orders` never touches `podStatus` (it is derived by the
server). `POST /orders` has full-replace semantics: omitted optional fields are cleared,
`dangerousGoods` defaults to `false` and `consigneeAcceptsDigital` to `true`.

If an approved record is later edited, or a blocking flag appears, it is reopened for review; a
`cmr.needs_review` webhook follows and `podStatus` falls back. Treat the **latest** decision webhook
for a record as current.

## 7. Route check (advisory)

`POST /route-check` answers whether a trip can run on the digital CMR alone, or needs a paper print.
It is stateless (nothing is stored, no record changes) and **advisory, not legal advice**.

Request (all fields required except `transitOverride`):

```json
{
  "takingOver": { "city": "Antwerp", "countryIso2": "BE" },
  "delivery": { "city": "Nuremberg", "countryIso2": "DE" },
  "transportDate": "2026-11-10",
  "dangerousGoods": false,
  "consigneeAcceptsDigital": true,
  "transitOverride": ["NL"]
}
```

The response holds `verdict` (`DIGITAL_OK`, `PRINT_RECOMMENDED` or `PRINT_REQUIRED`), `reasons` (rule
id R1 to R7, outcome, a readable `message`, basis and source link), `flags` (customs border, ferry,
stale rules data, eFTI note), the countries crossed, the route quality, the `dataVersion` dates of the
rules files and an `advisory` text. The rules are evaluated against the **transport date**.

- Route geometry comes from OpenRouteService (`driving-hgv`) when the server has an `ORS_API_KEY`.
  The key is **optional**: without it, or when OpenRouteService fails or is rate limited, the server
  uses recorded route fixtures for known place pairs and then the **countries_only** fallback (start
  and end country only, quality `countries_only`), so the endpoint always answers.
- Place addresses you send are used for geocoding at OpenRouteService (see `docs/PRIVACY.md`).
- `transitOverride` replaces the computed transit countries. An unknown code gives `422 UNKNOWN_COUNTRY`.

## 8. Webhooks

Register a target with `POST /webhooks` (`{ "url": "https://...", "events": ["cmr.approved"] }`) or on
the Integrations page. The response contains the `secret` (`whsec_...`) **once**.

### Events

| Event | Fires when |
| --- | --- |
| `cmr.captured` | A photo of a paper CMR was received. |
| `cmr.extracted` | The AI reading finished. |
| `cmr.needs_review` | A record is waiting for a human decision (also after a reopen). |
| `cmr.flagged` | New warning or blocking flags appeared. |
| `cmr.approved` | A record was approved. |
| `cmr.rejected` | A record was rejected. |
| `cmr.issued` | **Reserved.** Module A, does not fire before Phase 4. |
| `cmr.delivered` | **Reserved.** Module A, does not fire before Phase 4. |

You may subscribe to the reserved events already; nothing is sent until they are implemented.

### Payload

```json
{
  "id": "evt_...",
  "type": "cmr.approved",
  "occurredAt": "2026-11-10T09:30:00.000Z",
  "data": { "cmrId": "...", "publicId": "...", "reviewStatus": "APPROVED", "stage": "CAPTURED",
            "orderId": "...", "dsvOrderId": "DSV-RD-2026-100001", "origin": "PAPER",
            "captureMoment": "DELIVERY_POD", "podStatus": "APPROVED", "podComplete": true,
            "flagCodes": [], "headSeq": 7, "headHash": "...",
            "decidedBy": "office", "decidedAt": "2026-11-10T09:30:00.000Z" }
}
```

`data` always has the 13 base keys `cmrId`, `publicId`, `reviewStatus`, `stage`, `orderId`,
`dsvOrderId`, `origin`, `captureMoment`, `podStatus`, `podComplete`, `flagCodes`, `headSeq` and
`headHash`, plus extras per event (`pageCount`, `parseStatus` and `flags`, `flags`, `newFlags`,
`decidedBy` and `decidedAt`, `reason`). The exact schemas are in the OpenAPI document under webhooks.

### Headers

| Header | Value |
| --- | --- |
| `X-CMR-Signature` | `t=<unix seconds>,v1=<hex hmac_sha256(secret, t + "." + body)>` |
| `X-CMR-Event` | The event type. |
| `X-CMR-Event-Id` | Same as the body `id`. |
| `X-CMR-Delivery` | The delivery id (the same across retries of one event). |

`t` is the send time of **this attempt**. The body string is identical across attempts.

### Verifying the signature

Always verify over the **raw request body** (not a re-serialized object), compare in constant time
and reject old timestamps (replay protection, 300 s tolerance). Runnable Node.js example:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const SECRET = process.env.CMR_WEBHOOK_SECRET; // the whsec_... value shown once at registration
const TOLERANCE_S = 300;

function verify(header, rawBody, nowS = Math.floor(Date.now() / 1000)) {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? '');
  if (!m) return false;
  const t = Number(m[1]);
  if (!Number.isSafeInteger(t) || Math.abs(nowS - t) > TOLERANCE_S) return false;
  const expected = createHmac('sha256', SECRET).update(`${m[1]}.${rawBody}`).digest();
  const given = Buffer.from(m[2], 'hex');
  return given.length === expected.length && timingSafeEqual(expected, given);
}

createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8');
    if (!verify(req.headers['x-cmr-signature'], raw)) {
      res.writeHead(401).end();
      return;
    }
    const event = JSON.parse(raw);
    // 1. Deduplicate on event.id (delivery is at-least-once).
    // 2. Order by event.data.headSeq; keep the latest decision as current.
    // 3. Acknowledge quickly, do the work afterwards.
    res.writeHead(204).end();
  });
}).listen(8080);
```

### Delivery semantics

- **Acknowledge** with any 2xx status within **10 seconds**. Anything else (other status, timeout,
  connection error) is a failed attempt. Redirects are **not followed** and count as a failure.
- **Retry schedule:** 7 attempts in total. After a failed attempt the server waits 60, 120, 240, 480,
  960 and 1920 seconds before the next one. After the 7th failure the delivery stays failed in the
  delivery log (visible to an admin); use the changes feed (section 5) to catch up.
- **At-least-once and unordered:** an event can arrive more than once and events of one record can
  arrive out of order. **Deduplicate on `id`**, and order by `data.headSeq` (the position of the
  record in its audit chain). Treat the **latest decision webhook** (`cmr.approved`, `cmr.rejected`
  or a following `cmr.needs_review` after a reopen) as the current state of that record.
- **Targets:** production accepts only **public https** URLs. Localhost, private ranges, link-local
  and metadata addresses are refused at registration and again at send time (`URL_NOT_ALLOWED`).
  In development and test, `http://localhost` is allowed.
- On the free hosted demo, retries only run while the instance is awake (`docs/DEPLOY.md`).

## 9. What leaves the system

API and webhook payloads are allow-lists. They never contain driver names, driver contact data, the
driver attestation, signature images, extraction raw output, capture tokens or status tokens. Files
are downloadable per record with a key. Webhook delivery URLs are visible to admins only (host and
path, never the query string).

## 10. Secrets and their limits

- **API keys** are stored only as sha256 and an 8-character prefix. Shown once at creation.
- **Webhook subscription secrets are stored in plaintext.** HMAC needs the key itself, so it cannot be
  hashed. Treat database access accordingly. The secret is returned once at registration and never by
  `GET /webhooks`. To rotate, create a new subscription and delete the old one.
- Key creation and revocation are not written to the record audit chain (only `createdAt`,
  `revokedAt`, `lastUsedAt` and an application log line).

## 11. Notes for production use

- A Content Security Policy for `/api-docs` is planned for Phase 4. It will need
  `script-src 'self' 'unsafe-inline'`, `style-src 'self' 'unsafe-inline'`, `connect-src 'self'`,
  `img-src 'self' data: blob:` and `font-src 'self'`.
- The prototype runs as a single instance; the rate limiter and the failed-auth limiter are
  per-process.
