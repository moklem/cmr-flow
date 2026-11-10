# Phase 2: Office completeness, route checker and external API - Context

**Gathered:** 2026-11-10
**Status:** Ready for planning

<domain>
## Phase Boundary

DSV staff can see whether a trip can run on the digital CMR alone (route checker), manage capture QR codes and watch KPIs in the back office, and DSV IT systems can pull records and receive signed events through the REST API. Scope is fixed by ROADMAP.md Phase 2 (14 requirements: FR-R-01..04, FR-R-06..08, FR-O-05, FR-O-06, FR-API-01..04, FR-X-02). Module A creation (orders page create action, FR-O-04), the Leaflet route map (FR-R-05), CSV export (FR-O-07) and live-model tuning belong to other phases.

</domain>

<decisions>
## Implementation Decisions

### Route data source
- **D-01:** The user will obtain a free OpenRouteService key (`ORS_API_KEY`, Standard plan: 2,000 directions/day). Live ORS is used in dev and on the hosted demo.
- **D-02:** Countries crossed come from **Natural Earth admin-0 polygons + Turf point-in-polygon** (single-pass 1 km sampler, per-polygon-part bbox index, `ISO_A2_EH`), as already fixed in CLAUDE.md. ORS is only the route-geometry source. The user asked about an API that returns border crossings directly; two options were weighed (ORS `extra_info: countryinfo`, HERE `spans=countryCode`) and rejected: the polygon step is deterministic, works offline from a stored route, and `countryinfo` on `driving-hgv` has an unverified format and a reported mismatch. No LLM is involved anywhere in the route checker.
- **D-03:** Recorded fixtures: a **record script** calls ORS once per seeded order and **commits simplified GeoJSON routes** under `fixtures/routes/` (e.g. `scripts/record-routes.ts`). Unit tests use only these fixtures and never call ORS. Fixtures must include Duisburg-Lille (BE transit) and Rotterdam-Leeds (ferry or shuttle flag).
- **D-04:** Provider order at runtime is **live ORS first, fixture fallback**: when `ORS_API_KEY` is set, call ORS (route cache 7 days, geocode cache by normalised address, including null results); if ORS fails, is rate-limited or has no key, fall back to the recorded fixture for a seeded order; if none exists, degrade to `routeQuality: "countries_only"` from `takingOver.countryIso2` / `delivery.countryIso2`. A low-confidence geocode degrades to `countries_only`, never fails. A client-side limiter (<= 30/min) protects the quota during e2e.

### Route check in the office
- **D-05:** The check runs **when a record is linked to an order (automatic match or hand link) and on demand** (a "Re-run" action on the record). The result is stored on the record via the mutation kernel and appears in the audit trail. It is **not** a separate queue job after extraction.
- **D-06:** Inputs come from the **order** (origin, destination, transport date, `dangerousGoods`, `consigneeAcceptsDigital`); an unmatched record falls back to the **extracted CMR places** (takingOver / delivery) and the UI labels this "from CMR, not order".
- **D-07:** Surfaces: the record page **"Route check" tab** (verdict banner, reasons with basis and source link, country chips, ferry/customs flags, "Advisory, not legal advice" and the rules data date, per FR-R-06) and a **verdict chip per row in the inbox**. Not in scope: Orders page verdicts (page is Phase 3) and a standalone route-check form page (the stateless API endpoint covers that).
- **D-08:** Transit-country override (FR-R-04): **chips with add/remove plus a short reason**. Saving creates a new version through the kernel with a `route_override` audit event and recomputes the verdict; a "Reset to computed" button clears the override. Country codes are validated against the known country list; unknown countries fail closed in the rules engine.
- **D-09:** The rules engine `evaluateRoute` stays a **pure function** with rules R1-R7 and flags F1-F4 from SPEC §11.3, transport-date string logic and fail-closed behaviour; all 10 seeded verdicts (SPEC §19), the Serbia 2026-10-30 / 2026-11-16 date cases, Zagreb HR -> Vienna AT (R1) and a transit `BA` case (R4) are unit tests with fixed country lists.

### API keys and webhooks
- **D-10:** An **admin-only office page** creates and revokes API keys (shown once, stored as sha256), adds and deletes webhook subscriptions (secret shown once) and shows the **delivery log**. The seed also creates a **demo API key from env** so the demo works after every reset. Clerks do not see this page.
- **D-11:** Events that fire in Phase 2: `cmr.captured`, `cmr.extracted`, `cmr.needs_review`, `cmr.flagged`, `cmr.approved`, `cmr.rejected`. `cmr.issued` and `cmr.delivered` are listed in the OpenAPI document as reserved but only fire from Phase 3.
- **D-12:** The webhook URL SSRF guard **blocks private ranges, localhost, link-local and metadata IPs in production** (checked at registration and again at send time) and accepts only public https. When `NODE_ENV` is `development` or `test`, `http://localhost` is allowed so a local receiver works.
- **D-13:** API `approve` / `reject` use the **same kernel path and rules as a clerk**: blocking flags still refuse approval, and the audit event records the **API key's name as actor with role `api`**. No override parameter and no scopes in Phase 2.
- **D-14:** `Order.podStatus` (already in the schema) is **updated inside the kernel** on approve, reject and flag changes. Outbox `WebhookDelivery` rows are written in the same transaction with the **exact body string stored once**; every event payload carries `podStatus`, `dsvOrderId`, `origin`, `captureMoment` and `podComplete` (FR-X-02). A pg-boss dispatcher sends them with HMAC `X-CMR-Signature: t=<unix>,v1=<hex>` and retries on the app schedule [60, 120, 240, 480, 960, 1920] s, each attempt a new job with `startAfter`.

### Capture QR codes page (FR-O-05)
- **D-15:** A capture link is **one reusable link per physical location** (label e.g. "Terminal Venlo, Dock 3"), opening `/s/{token}` for any driver any number of times; the label is stored with each capture so records show their origin. Admin can revoke. No single-use codes. (`CaptureLink` model already exists with `label`, `orderHint`, `expiresAt`.)
- **D-16:** The printable sheet is **one A4 page**: location label, one large QR code (error correction M, at least 8 px per module) and four short instruction blocks (EN, DE, NL, PL, three steps each), printed with a browser print stylesheet. No PDF library in this phase; strings still go through next-intl.

### KPI header (FR-O-06)
- **D-17:** "Today" is the **Europe/Berlin calendar day**. Records today = captured since local midnight; median minutes = capture timestamp to approval event over records approved today; open reviews = needs-review records grouped by flag, one chip per flag with its count that links to the inbox filtered by that flag.
- **D-18:** The KPI strip sits **at the top of the inbox and the inbox plus header auto-refresh every 30 seconds** (live feel in the demo). Computed per request from the DB.

### Amendments after research (2026-11-10, user-confirmed)
- **D-19 (amends D-08):** A transit override is an **audit event only** (`route_override`) plus the updated stored route result on the record. It does **not** create a `CmrVersion` and does not reopen an approved record (SPEC 24.9), because the route check is advisory. The verdict still recomputes and the override is audited.
- **D-20 (amends D-15/FR-O-05 access):** Clerks and admins can **view and print** the capture QR page; only **admins create and revoke** links.
- **D-21 (amends D-03):** The route fixtures are **blocked on a real ORS key**. No `--synthetic` mode. The plan includes a human checkpoint (get the free ORS key, run `scripts/record-routes.ts`, commit fixtures). Rules-engine and sampler unit tests must not depend on fixtures: they use hand-built fixed country lists and small hand-built geometries; fixture-dependent tests and the 10-order verdict check run after the checkpoint.
- **D-22 (planner defaults accepted from research):** `POST /cmrs` and `GET /cmrs/{id}/pdf` return `501 NOT_IMPLEMENTED` in the standard error shape until Phase 3 and are marked planned in OpenAPI; `GET /cmrs` is an `(updatedAt asc, id asc)` changes feed with an opaque cursor; `cmr.flagged` payload as proposed in 02-RESEARCH.md; one human-verify checkpoint before `pnpm add` of the five new packages.

- **D-23 (amends D-05, user-confirmed 2026-11-10):** The route check is still triggered **only** by an order link (automatic or by hand, including an office edit that changes the order) and by on-demand Re-run, never on every capture. The **delivery mechanism is a short pg-boss job** on the `route` queue so slow ORS calls (worst case about 30 s) never delay extraction or the link action, and a pending check survives an app restart. This replaces D-05's "not a separate queue job" wording; the user asked that it add no manual work for clerks (it adds none).

### Claude's Discretion
- Module and file layout for `lib/route`, `lib/webhooks`, `lib/api/v1`, exact queue job names and the geocode/route cache table shape (SPEC §24.1 amendments apply).
- Pagination style and cursor format for `GET /cmrs`, rate limits on `/api/v1`, and who may open `/api-docs` (follow SPEC §13 and NFR-06 defaults; the docs UI must work under the CSP).
- Stale-rules banner wording and placement (F3), chip wording, and the minimal read-only order lookups the API needs.
- Which OpenAPI library to use (STACK.md recommends `@asteasolutions/zod-to-openapi` 9.1.0).

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Requirements and scope
- `docs/SPEC.md` §11 (route checker, rules R1-R7, F1-F4, result shape), §12 (back office FR-O-*), §13 (API and webhooks), §19 (10 seeded orders and expected verdicts), §24 (amendments, especially 24.1 data model, 24.3 decisions, 24.9 reopened approvals, 24.10 hardening)
- `.planning/ROADMAP.md` — Phase 2 goal and five success criteria
- `.planning/REQUIREMENTS.md` — Phase 2 requirement checklist (FR-R-*, FR-O-05/06, FR-API-*, FR-X-02)
- `.planning/PROJECT.md` — core value, constraints, key decisions
- `CLAUDE.md` — fixed stack decisions, principles (rules are data, honest legal wording, advisory route checker)

### Prior phase
- `.planning/phases/01-kernel-and-module-b-walking-skeleton-deployed/01-CONTEXT.md` — kernel, audit, auto-approval and hosting decisions carried forward
- `.planning/phases/01-kernel-and-module-b-walking-skeleton-deployed/01-VERIFICATION.md` — what Phase 1 verified and its known gaps

### Research
- `.planning/research/STACK.md` — Geo: Natural Earth + Turf + ORS (single-pass sampler, ferry bit flag 8 also covers shuttle trains, quotas, caching, failure mode), OpenAPI/Scalar notes, `rate-limiter-flexible`, SSRF and pg-boss scheduling notes
- `.planning/research/ARCHITECTURE.md` — mutation kernel and architecture notes
- `.planning/research/PITFALLS.md` — known pitfalls

### Data
- `data/ecmr-parties.json`, `data/eu-members.json`, `data/route-rules-meta.json` — rules as data with `checkedOn` dates and sources (verify the party list against the UN Treaty Collection before the demo)
- `data/borders/ne_50m_admin_0_countries.geojson` — Natural Earth borders already fetched by `scripts/fetch-borders.ts`

### External (user-raised)
- ORS extra-info docs (`countryinfo`): https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/extra-info — evaluated and not adopted (D-02)

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `lib/api/define-route.ts`, `lib/api/errors.ts`, `lib/api/rate-limit.ts`, `lib/api/client-ip.ts`: route wrapper with zod parsing, CSRF, session auth modes (`none` / `office` / `office:admin`) and the standard error shape; extend it with a Bearer API-key auth mode for `/api/v1`.
- Prisma models already present: `WebhookSubscription`, `WebhookDelivery` (outbox with `body`, `attempts`, `nextAttemptAt`), `ApiKey`, `CaptureLink`, `Order.podStatus`; the Phase 1 kernel already writes webhook outbox rows.
- `lib/jobs/` (`boss.ts`, `queues.ts`, `start.ts`, `handlers/{extract,sweep,contact-purge}.ts`): pg-boss started from `instrumentation.ts`; add the webhook dispatcher and route-check handler here.
- `lib/office/inbox-query.ts` and `app/(office)/inbox/page.tsx`: where the KPI strip and the route verdict chip attach; `app/(office)/cmr/[id]` holds the record tabs where "Route check" is added.
- `app/api/internal/capture-links/[token]/route.ts` and `scripts/demo-reset.ts`: capture links already resolve and are seeded; the QR admin page builds on them.
- `data/` rules files and the Natural Earth GeoJSON already exist; `lib/data/loaders.ts` loads rules data.
- `lib/legal/` holds the single legal-wording module with the forbidden-phrase test; route checker strings must go through it and next-intl.

### Established Patterns
- Single mutation kernel is the only writer of versions, audit events, projections, outbox rows and jobs (`mutate()`); route results and overrides must go through it.
- Pure, unit-tested functions before any UI (rules engine, 1 km sampler); `fixtures/` for recorded data; no network in unit tests.
- Office session is a stateless JWT cookie with CSRF via Origin; approval is human-only and blocked by block flags; APIs return `{error: {code, message, details?}}`.

### Integration Points
- Kernel: add a route-check step on order link and a `route_override` event type; extend webhook outbox payload (podStatus etc.).
- `proxy.ts` is not used (auth in layouts and route handlers); Bearer-key auth for `/api/v1` belongs in the route wrapper, not a proxy.
- Inbox query, record page and a new admin page connect through the existing `(office)` layout and its role check.

</code_context>

<specifics>
## Specific Ideas

- The user asked whether an API could supply border crossings instead of the polygon step ("you don't need an LLM for that"). Clarified that no LLM is used; ORS plus local polygons stays. A short note on this belongs in `docs/SPEC.md` §11.2 or the plan so it is not re-asked.
- The user did not know what API keys and webhooks are for. The agreed rationale: API key = DSV IT systems pull records; webhook = we push signed events (e.g. `cmr.approved` as the invoicing trigger). The admin page with a visible delivery log is chosen so the integration can be shown live in the demo.

</specifics>

<deferred>
## Deferred Ideas

- Leaflet route map on the Route check tab (FR-R-05, should)
- Orders page with per-order route verdict and the create-CMR action (FR-O-04, Phase 3)
- Standalone office route-check form page (the stateless `POST /api/v1/route-check` covers it)
- API key scopes (read-only vs write)
- CSV export of the filtered inbox (FR-O-07, should)
- Mapping table to Fraunhofer IML / Open Logistics Foundation eCMR data model (FR-API-05, should)
- Per-language A4 sheets or a generated PDF QR sheet

</deferred>

---

*Phase: 2-Office completeness, route checker and external API*
*Context gathered: 2026-11-10*
