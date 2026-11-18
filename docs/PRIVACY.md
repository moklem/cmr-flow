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

## Phase 3: live extraction, hardening and demo

Written 2026-11-17 for the pitch prototype (NFR-06, NFR-07). Plain statements, no legal assessment.

1. **Free-tier model data policy.** The prototype uses free OpenRouter endpoints with
   `data_collection=allow` as its chosen path. A free-tier provider may log prompts and may train on
   them. The chosen model and the upstream provider that actually served it are recorded in
   `docs/EVAL.md` once plan 03-11 locks the model (the name is filled in there, not here).
2. **Only invented data is ever sent.** The only images sent to a model are invented, printed CMRs
   and their phone photos. `fixtures/phone-photos/` and `fixtures/recordings/` contain only such
   data and model outputs on it. A real CMR, a real delivery note or a real customer name never goes
   to a free endpoint.
3. **OpenRouter account setting.** The OpenRouter account has a separate privacy setting for free
   models. It must allow them, otherwise requests to free endpoints fail with 404.
4. **No EU residency for the model call.** Render hosting and the database are in Frankfurt (EU), but
   the call to the model is not guaranteed to be served in the EU. The provider that answered is
   stored with each extraction.
5. **No geolocation is collected.** The app never asks a phone for its position, and the
   Permissions-Policy header switches the browser feature off. A unit test scans `app`, `components`
   and `lib` for geolocation APIs. Any future use of geolocation would need consent, a screen that
   asks for it and a change to this document first. The route checker sends only the invented place
   details of seeded orders to OpenRouteService.
6. **Machine translation.** The Dutch (NL) and Polish (PL) driver texts are machine-translated by
   Claude and have not been reviewed by a native speaker. Wording errors are possible.
7. **Demo reset.** The admin demo reset deletes all captured data on request. It exists only while
   `ALLOW_DEMO_RESET=true` and must stay off on any instance that holds data worth keeping.
8. **Render Free Postgres.** The free database has no backups and expires 30 days after it is
   created. Data on the demo instance can disappear without warning.
9. **Service worker scope.** The service worker caches only static assets and the field shell. It
   never caches API responses, status pages or verify pages, so no record data is stored by it.
10. **Link lifetimes and retention.** Arrival links expire after 7 days by default
    (`ARRIVAL_LINK_DAYS`) and capture links after 90 days (`CAPTURE_LINK_DAYS`); neither is unlimited
    by default, an administrator can revoke either earlier, and the seeded "Demo dock" link is renewed
    on every seed. The retention settings described above (`RETENTION_DAYS`,
    `CONTACT_RETENTION_DAYS`) are unchanged.

11. **Risk note: token in the cached offline shell (accepted).** To open `/s/<token>` and
    `/a/<token>` offline, the service worker stores one token-free copy of the page shell per prefix
    (`/s/_shell`, `/a/_shell`). The page reads its token from the browser location, but the stored
    HTML body is the response to the first visit on that device and can still contain the token
    of that visit (for example in serialized page data). The risk is limited: the copy stays on the
    same device (browser Cache Storage), there is one entry per prefix, it is kept for one day, it
    holds no record data, and the token only opens a capture screen or an arrival page that
    anyone holding the link could open anyway. It is accepted for the prototype; the e2e test checks
    that no cache key contains a token and that no API, status or verify response is cached. A
    shared or lost device could still expose the token of its last visit for up to a day.
12. **Demo reset and audit history.** The admin demo reset (item 7) also deletes the whole audit
    history of the instance, including the hash chain, because the immutability triggers are
    switched off for the reset. That is by design for a demo instance. The flag is on only on the
    hosted pitch instance, with a strong admin password, and is switched off again after 2026-12-09.

Security headers (CSP, `frame-ancestors 'none'`, nosniff, a restrictive Permissions-Policy and HSTS
over https) are set on every response. The CSP keeps `'unsafe-inline'` for scripts and styles
(a nonce would force dynamic rendering of every page); this is a documented residual risk.
The public token lookups are rate limited per client IP.
