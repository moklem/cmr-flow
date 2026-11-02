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
  removed") without breaking the chain.
- **Field users.** Drivers and dock staff do not log in. We record the name they typed, a device
  ID and the time. This is "who said they were whom", not verified identity.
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
Phase 1. Because the history tables are immutable, deletion of a record is a later, explicit
design decision.
