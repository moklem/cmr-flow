# Privacy and data handling (prototype)

Status: prototype notes for NFR-07, written during Phase 1. Not legal advice and not a full data
protection assessment. Re-check every point below before any real personal data is processed.

## What is stored and where

- **Hosting.** Render web service and Render PostgreSQL in the Frankfurt (EU) region.
- **Originals.** Every photographed page is stored as the exact bytes received (`bytea` in
  Postgres, hashed with sha256 on receipt). They are never altered; derived copies would be
  separate files.
- **Audit chain.** The append-only, hash-chained audit log stores only a pseudonymous actor
  reference and a role (`{ref, kind}`), never a name, device ID or IP address (D-11). Names,
  device IDs and IP addresses live in a separate actor profile that can be redacted ("Name
  removed") without breaking the chain. Since 2026-11-09 the name the driver typed is also kept
  out of the hashed `captured` event (it is stored only in the mutable record metadata); events
  captured before that date still contain it.
- **Field users.** Drivers and dock staff do not log in. We record the name they typed, a device
  ID and the time. This is "who said they were whom", not verified identity.
- **Driver contact (2026-11-04, SPEC 24.8).** After sending, the driver may give one mobile
  number or one email address (typed twice, not verified). Purpose: the office can reach the driver
  when something is wrong with a document, for example a photo that cannot be read. Where: a
  separate mutable `DriverContact` table keyed by device ID, and the driver's own phone
  (localStorage). It is never written to the audit chain, versions, webhooks, the status page, the
  API or the CSV export. Who sees it: logged-in office users, on the record page only. Retention:
  deleted `CONTACT_RETENTION_DAYS` (default 90) after the last update or use (a new capture from
  the same device counts as use) by a daily job. The driver can change it from the phone menu.
- **No real personal data in the repo.** Fixtures, seeds and tests use invented companies,
  people and plates.

## The vision model (OpenRouter)

Extraction sends the page images to a third-party model provider through OpenRouter. In Phase 1
the default is `EXTRACTION_MODE=mock`, which sends nothing anywhere.

### Free OpenRouter endpoints: only invented fixtures

Free OpenRouter endpoints (model slugs with the free-tier suffix) **may log prompts** and may use
them for training, and they are rate limited: about **20 req/min** and about 50 requests per day
without purchased credit. Therefore **only invented fixtures** (the generated images under
`fixtures/cmr-images/`) may be sent to a free endpoint. Never send a real CMR, a real delivery
note or any real customer data to a free endpoint.

### Routing settings used

`provider.data_collection` is set on every request from `OPENROUTER_DATA_COLLECTION`:

| `OPENROUTER_DATA_COLLECTION` | Slug | Effective setting |
|---|---|---|
| unset | paid slug | `deny` (the provider must not store or train on prompts) |
| unset | free-tier slug | `allow` (free endpoints are usually excluded by `deny`, which would leave no eligible endpoint and the request would fail with 404) |
| `deny` | any | `deny` |
| `allow` | any | `allow` |

`allow` means the provider may log or train on prompts. The boot check (`pnpm check:model`, also
run when the live worker starts) prints a loud warning when a free-tier slug is combined with an
explicit `deny`. The request also sets `require_parameters: true`, so a provider that ignores the
tool parameters is skipped.

### EU residency of the model call

OpenRouter's in-region EU routing is a Business/Enterprise feature. A student account cannot
assume it, so the call may be served from outside the EU. The response `provider` field is stored
with each extraction so the provider actually used is on record. Re-check the provider's policy
and OpenRouter's current terms before any real data is sent.

## Retention

`RETENTION_DAYS` (default 3650) documents the intended retention. No automatic deletion exists in
Phase 1 for records. Because the history tables are immutable, deletion of a record is a later,
explicit design decision.

The one automatic deletion is the driver contact: a daily job removes contacts that were neither
updated nor used for `CONTACT_RETENTION_DAYS` (default 90) days. It is the reason the contact lives
outside the hash chain.

## Phase 2: route checker, API and webhooks

- **OpenRouteService (route checker).** To geocode and route an order, the place details of the
  taking-over and delivery places (address, postcode, city, country) are sent to OpenRouteService
  (`api.openrouteservice.org`, `driving-hgv`) when `ORS_API_KEY` is set. The demo uses invented
  places. Results are cached (geocodes by normalised address, routes for 7 days), so a repeated check
  does not send the same address again. Without a key, or when the call fails, recorded fixtures and
  then the country-only fallback are used and nothing is sent. Re-check OpenRouteService's terms
  and data location before any real addresses are processed.
- **API keys** are shown once at creation and stored only as a sha256 hash and an 8-character prefix.
  Webhook subscription secrets are stored in plaintext because HMAC signing needs the key (see
  `docs/API.md`).
- **API and webhook payloads are allow-lists.** They carry record and order identifiers, status, flag
  codes, the extracted CMR fields (API read only) and audit hashes. They never contain the driver's
  name, driver contact, the driver attestation, signature images, capture or status tokens. The route
  check result in the API leaves out who overrode it and the free-text reason.
- **Webhook URLs** are supplied by an administrator and guarded: production accepts only public https
  targets and refuses private, loopback, link-local and metadata addresses at registration and at send
  time. The delivery log shows host and path only, never a query string.
- **Capture links** are one reusable link per physical location and can be revoked by an
  administrator; a revoked link behaves like an unknown one.
