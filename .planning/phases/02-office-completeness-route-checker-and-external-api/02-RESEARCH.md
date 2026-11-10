# Phase 2: Office completeness, route checker and external API - Research

**Researched:** 2026-11-10
**Domain:** Pure rules engine + OpenRouteService routing + Natural Earth polygons; REST API v1 with OpenAPI 3.1; signed webhooks on pg-boss 12; back-office KPI/QR/admin pages on Next 16
**Confidence:** MEDIUM-HIGH (HIGH for everything verified against the repo, installed packages and local experiments; MEDIUM for ORS live response details because no ORS key exists yet and the docs pages do not show full response samples)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Route data source**
- **D-01:** The user will obtain a free OpenRouteService key (`ORS_API_KEY`, Standard plan: 2,000 directions/day). Live ORS is used in dev and on the hosted demo.
- **D-02:** Countries crossed come from **Natural Earth admin-0 polygons + Turf point-in-polygon** (single-pass 1 km sampler, per-polygon-part bbox index, `ISO_A2_EH`), as already fixed in CLAUDE.md. ORS is only the route-geometry source. The user asked about an API that returns border crossings directly; two options were weighed (ORS `extra_info: countryinfo`, HERE `spans=countryCode`) and rejected: the polygon step is deterministic, works offline from a stored route, and `countryinfo` on `driving-hgv` has an unverified format and a reported mismatch. No LLM is involved anywhere in the route checker.
- **D-03:** Recorded fixtures: a **record script** calls ORS once per seeded order and **commits simplified GeoJSON routes** under `fixtures/routes/` (e.g. `scripts/record-routes.ts`). Unit tests use only these fixtures and never call ORS. Fixtures must include Duisburg-Lille (BE transit) and Rotterdam-Leeds (ferry or shuttle flag).
- **D-04:** Provider order at runtime is **live ORS first, fixture fallback**: when `ORS_API_KEY` is set, call ORS (route cache 7 days, geocode cache by normalised address, including null results); if ORS fails, is rate-limited or has no key, fall back to the recorded fixture for a seeded order; if none exists, degrade to `routeQuality: "countries_only"` from `takingOver.countryIso2` / `delivery.countryIso2`. A low-confidence geocode degrades to `countries_only`, never fails. A client-side limiter (<= 30/min) protects the quota during e2e.

**Route check in the office**
- **D-05:** The check runs **when a record is linked to an order (automatic match or hand link) and on demand** (a "Re-run" action on the record). The result is stored on the record via the mutation kernel and appears in the audit trail. It is **not** a separate queue job after extraction.
- **D-06:** Inputs come from the **order** (origin, destination, transport date, `dangerousGoods`, `consigneeAcceptsDigital`); an unmatched record falls back to the **extracted CMR places** (takingOver / delivery) and the UI labels this "from CMR, not order".
- **D-07:** Surfaces: the record page **"Route check" tab** (verdict banner, reasons with basis and source link, country chips, ferry/customs flags, "Advisory, not legal advice" and the rules data date, per FR-R-06) and a **verdict chip per row in the inbox**. Not in scope: Orders page verdicts (page is Phase 3) and a standalone route-check form page (the stateless API endpoint covers that).
- **D-08:** Transit-country override (FR-R-04): **chips with add/remove plus a short reason**. Saving creates a new version through the kernel with a `route_override` audit event and recomputes the verdict; a "Reset to computed" button clears the override. Country codes are validated against the known country list; unknown countries fail closed in the rules engine.
- **D-09:** The rules engine `evaluateRoute` stays a **pure function** with rules R1-R7 and flags F1-F4 from SPEC §11.3, transport-date string logic and fail-closed behaviour; all 10 seeded verdicts (SPEC §19), the Serbia 2026-10-30 / 2026-11-16 date cases, Zagreb HR -> Vienna AT (R1) and a transit `BA` case (R4) are unit tests with fixed country lists.

**API keys and webhooks**
- **D-10:** An **admin-only office page** creates and revokes API keys (shown once, stored as sha256), adds and deletes webhook subscriptions (secret shown once) and shows the **delivery log**. The seed also creates a **demo API key from env** so the demo works after every reset. Clerks do not see this page.
- **D-11:** Events that fire in Phase 2: `cmr.captured`, `cmr.extracted`, `cmr.needs_review`, `cmr.flagged`, `cmr.approved`, `cmr.rejected`. `cmr.issued` and `cmr.delivered` are listed in the OpenAPI document as reserved but only fire from Phase 3.
- **D-12:** The webhook URL SSRF guard **blocks private ranges, localhost, link-local and metadata IPs in production** (checked at registration and again at send time) and accepts only public https. When `NODE_ENV` is `development` or `test`, `http://localhost` is allowed so a local receiver works.
- **D-13:** API `approve` / `reject` use the **same kernel path and rules as a clerk**: blocking flags still refuse approval, and the audit event records the **API key's name as actor with role `api`**. No override parameter and no scopes in Phase 2.
- **D-14:** `Order.podStatus` (already in the schema) is **updated inside the kernel** on approve, reject and flag changes. Outbox `WebhookDelivery` rows are written in the same transaction with the **exact body string stored once**; every event payload carries `podStatus`, `dsvOrderId`, `origin`, `captureMoment` and `podComplete` (FR-X-02). A pg-boss dispatcher sends them with HMAC `X-CMR-Signature: t=<unix>,v1=<hex>` and retries on the app schedule [60, 120, 240, 480, 960, 1920] s, each attempt a new job with `startAfter`.

**Capture QR codes page (FR-O-05)**
- **D-15:** A capture link is **one reusable link per physical location** (label e.g. "Terminal Venlo, Dock 3"), opening `/s/{token}` for any driver any number of times; the label is stored with each capture so records show their origin. Admin can revoke. No single-use codes. (`CaptureLink` model already exists with `label`, `orderHint`, `expiresAt`.)
- **D-16:** The printable sheet is **one A4 page**: location label, one large QR code (error correction M, at least 8 px per module) and four short instruction blocks (EN, DE, NL, PL, three steps each), printed with a browser print stylesheet. No PDF library in this phase; strings still go through next-intl.

**KPI header (FR-O-06)**
- **D-17:** "Today" is the **Europe/Berlin calendar day**. Records today = captured since local midnight; median minutes = capture timestamp to approval event over records approved today; open reviews = needs-review records grouped by flag, one chip per flag with its count that links to the inbox filtered by that flag.
- **D-18:** The KPI strip sits **at the top of the inbox and the inbox plus header auto-refresh every 30 seconds** (live feel in the demo). Computed per request from the DB.

### Claude's Discretion
- Module and file layout for `lib/route`, `lib/webhooks`, `lib/api/v1`, exact queue job names and the geocode/route cache table shape (SPEC §24.1 amendments apply).
- Pagination style and cursor format for `GET /cmrs`, rate limits on `/api/v1`, and who may open `/api-docs` (follow SPEC §13 and NFR-06 defaults; the docs UI must work under the CSP).
- Stale-rules banner wording and placement (F3), chip wording, and the minimal read-only order lookups the API needs.
- Which OpenAPI library to use (STACK.md recommends `@asteasolutions/zod-to-openapi` 9.1.0).

### Deferred Ideas (OUT OF SCOPE)
- Leaflet route map on the Route check tab (FR-R-05, should)
- Orders page with per-order route verdict and the create-CMR action (FR-O-04, Phase 3)
- Standalone office route-check form page (the stateless `POST /api/v1/route-check` covers it)
- API key scopes (read-only vs write)
- CSV export of the filtered inbox (FR-O-07, should)
- Mapping table to Fraunhofer IML / Open Logistics Foundation eCMR data model (FR-API-05, should)
- Per-language A4 sheets or a generated PDF QR sheet
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| FR-R-01 | Geocode with ORS, cached; fallback to `countries_only` | ORS structured geocode + `GeoCache`; acceptance rule that does not reject fallback matches for invented streets (Pitfall 7); never cache provider failures (Pitfall 8) |
| FR-R-02 | HGV route via ORS, cached; recorded/fixture provider as fallback | ORS `driving-hgv/geojson` request/response, `radiuses:[-1,-1]`, ferry bit from `extras.waycategory`, `RouteCache` 7 d, provider chain with injected providers, fixture format and record script |
| FR-R-03 | Countries crossed from Natural Earth (`ISO_A2_EH`, per-part bbox, single-pass sampler) | Verified sampler + per-part index experiment (22 ms for 287 km); edge cases: coastal start points are `null`, bridges are not ferries, 2 km transit rule, declared start/end countries |
| FR-R-04 | Editable transit list, audited override, recomputed verdict | `route_override` event + projection, validated against `loadIsoCountries()`, override survives Re-run (Open Question 1 on "new version") |
| FR-R-06 | UI always shows "Advisory, not legal advice" and data date | One key in `lib/legal/labels.ts` + `legal.json`; `dataVersion` in the result; forbidden-phrase test still applies |
| FR-R-07 | `POST /api/v1/route-check` stateless | Same pipeline function, no kernel call; ORS/fixture/countries_only chain; documented in OpenAPI |
| FR-R-08 | Pure rules engine `evaluateRoute`, R1-R7, F1-F4, date-string logic, fail-closed | Pure function signature, R2-instead-of-R1 for future parties, data from `data/*.json` including real dates (RS 2026-11-02, GB 2020-03-19) |
| FR-O-05 | Capture QR codes page with printable A4 sheet in 4 languages | `qrcode` SVG (version 5, 45 units incl. margin), `createTranslator` per language (NOT `getTranslations({locale})`), print CSS, sidebar hidden in print, revoke |
| FR-O-06 | KPI header | `berlinDayStart()` pure function (DST-tested), JS median over `decidedAt - capturedAt`, `unnest("flagCodes")` group-by, `router.refresh()` every 30 s |
| FR-API-01 | `/api/v1` JSON, Bearer API keys (hashed), consistent error shape | New `auth: 'api'` mode in `defineRoute`, sha256 lookup, per-key and per-IP limiter, 401 with `WWW-Authenticate` |
| FR-API-02 | Endpoints for orders, cmrs, versions, files, pdf, events, verify, approve, reject, route-check, webhooks | Endpoint-to-code map; `POST /cmrs` and `GET /pdf` depend on Phase 3 (Open Question 3: return 501 `NOT_IMPLEMENTED`); keyset cursor on `(updatedAt, id)` |
| FR-API-03 | Signed webhooks (HMAC), app-controlled retry schedule, delivery log | Dispatcher design (CAS claim, per-attempt job with `startAfter`, `retryLimit: 0`, attempt table, fresh `t` per attempt), SSRF guard bound to the socket via `lookup`, IP-literal gap |
| FR-API-04 | OpenAPI 3.1 from zod at `/api/v1/openapi.json`, docs at `/api-docs` | zod-to-openapi 9.1.0 verified against zod 4.6.7 (incl. `registerWebhook`), Scalar React bundle, config keys verified in 0.9.88 types |
| FR-X-02 | Order-level `podStatus` and richer webhook payload | Kernel enrichment step after the projection patch, `recomputePodStatus` with Order row lock, pure `podComplete` |
</phase_requirements>

## Summary

Phase 2 is mostly assembly on top of the Phase 1 kernel, with three genuinely new engines: a pure route rules engine, a route pipeline (ORS or recorded fixture, then Natural Earth polygons), and a webhook dispatcher. Everything that decides something (rules, 1 km sampler, retry schedule, HMAC, SSRF address classification, cursor, Berlin day, median, `podStatus`) should be a small pure function with unit tests, and everything that touches the network (ORS, webhook receivers) must sit outside `mutate()`.

The research found several things that change the plan compared with the CONTEXT text. (1) The Phase 1 guard test forbids any write to `webhookDelivery` outside the kernel, so the dispatcher needs an explicit allow-list entry (or a kernel-owned function). (2) The kernel guard in `mutate()` refuses any approval by a non-`office_user`, so D-13 (API key approves) needs a deliberate, tested `api_client` exception. (3) `Order.podStatus` and the richer webhook payload need a new enrichment step inside `mutate()` (and in `createCmr` for `cmr.captured`); the existing outbox integration test asserts the exact `data` object and will have to change. (4) "Every attempt appears in the delivery log" cannot be met by the current `WebhookDelivery` row (one row, one counter): add an attempt table. (5) Node's `lookup` hook is not called for IP-literal URLs, so an SSRF guard that only hooks DNS can be bypassed with `http://127.0.0.1`; verified by experiment. (6) `getTranslations({locale})` would not give four languages on the A4 sheet because `i18n/request.ts` ignores the requested locale and reads the cookie; use `createTranslator` with `loadMessages()`. (7) Sea gaps in Natural Earth are not ferries (the Oresund bridge shows a 21 km `null` run, and coastal city centroids can fall outside their polygon), so ferry detection must come from ORS `waycategory` bit 8 and start/end countries from the declared places.

**Primary recommendation:** Build bottom-up in this order: schema migration and env, then the pure cores (rules engine, sampler/segmenter, HMAC/retry/SSRF classifier, cursor, Berlin day, podStatus), then the kernel changes (routeCheck projection, enriched outbox, podStatus, API actor), then the route pipeline and record script, then the dispatcher and `/api/v1`, then the office pages. Use no new HTTP, HMAC or SSRF libraries (Node built-ins are enough); add only Turf (three modular packages), `@asteasolutions/zod-to-openapi` 9.1.0 and `@scalar/api-reference-react`.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Route rules engine `evaluateRoute` | API / Backend (pure lib) | — | Pure function, reused by office page, kernel step and `/api/v1/route-check`; no UI logic |
| Geocode, routing, country sampling | API / Backend | Database (cache tables) | Needs the ORS key and the 3 MB polygon file; never in the browser |
| Route check storage and override | API / Backend (kernel) | Database | Must be audited and hash-chained, so it goes through `mutate()` |
| Route verdict display, override chips | Browser / Client (small client island) | Frontend Server (SSR tab) | Tab content is server-rendered; chips editing is a client component calling an office route handler |
| KPI strip and 30 s refresh | Frontend Server (SSR) | Browser (timer calling `router.refresh()`) | Computed per request from the DB; the browser only triggers a refresh |
| Capture QR sheet | Frontend Server (SSR, QR as inline SVG) | Browser (print dialog) | Static per link; no client logic besides the print button |
| API key auth, rate limit, cursor paging | API / Backend | Database | Wrapper in `defineRoute`; keys stored as sha256 |
| OpenAPI generation | API / Backend | CDN / Static (document is static) | Generated from zod specs at build or first request |
| API docs UI (`/api-docs`) | Browser / Client (Scalar is a client-side Vue app) | — | Client component with `ssr: false` |
| Webhook outbox rows, podStatus | API / Backend (kernel) | Database | Same transaction as the event so state and notification cannot diverge |
| Webhook dispatch, retries, SSRF guard | API / Backend (pg-boss worker) | Database (delivery and attempt rows) | Runs in the instrumentation-started worker; durable via pg-boss jobs |
| Admin page for keys, webhooks, delivery log | Frontend Server | API / Backend (`office:admin` handlers) | Admin-only; secrets shown once in the creation response |

## Standard Stack

### Core (new in Phase 2)
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `@turf/boolean-point-in-polygon` | 7.4.0 | Point-in-polygon for country lookup | Named in CLAUDE.md; modular Turf; used in the verified experiment [VERIFIED: npm registry, ran locally] |
| `@turf/helpers` | 7.4.0 | `point()`, `polygon()` constructors | Peer of the above [VERIFIED: npm registry] |
| `@turf/simplify` | 7.4.0 | Douglas-Peucker for fixture/cache geometry | SPEC FR-R-02 names Douglas-Peucker; API `simplify(geojson, {tolerance, highQuality})` ran locally [VERIFIED: ran locally] |
| `@asteasolutions/zod-to-openapi` | 9.1.0 | OpenAPI 3.1 from zod 4 | Generated a valid 3.1 document from zod 4.6.7 incl. `registerWebhook` [VERIFIED: ran locally] |
| `@scalar/api-reference-react` | 0.9.88 | Docs UI at `/api-docs` | Bundled client component (no CDN), peers react 18/19 [VERIFIED: npm registry, inspected package] |

No other new runtime dependency is needed. Use Node built-ins: `node:crypto` (HMAC, sha256, `timingSafeEqual`, `randomBytes`), `node:net` (`BlockList`, `isIP`), `node:dns`, `node:http`/`node:https` (webhook POST with a `lookup` hook), `Intl.DateTimeFormat` (Berlin day). The existing `qrcode` 1.5.4, `next-intl` 4.14.9, `zod` 4.6.7, `pg-boss` 12.38.0, `jose` and `lib/api/rate-limit.ts` cover the rest.

Do NOT add `@turf/along`, `@turf/length`, `@turf/bbox` (own 30-line haversine sampler and own per-part bbox), `undici`, `ssrf-req-filter`-style packages, `rate-limiter-flexible` (the existing in-memory limiter is enough for one Render instance), `swagger-ui`, or a JWT/API-key library.

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| zod-to-openapi 9.1.0 | `zod-openapi` 6.0.2 | Less ceremony, no registry object; not chosen because SPEC names zod-to-openapi and it already works with `registerWebhook` |
| Scalar React | Swagger UI | Heavier, no advantage |
| `node:https` + `lookup` | global `fetch` + undici `Agent` | `fetch` cannot take a per-request dispatcher without importing `undici`; `https.request({lookup})` binds the check to the connection with no dependency (verified) |
| In-memory outbound ORS limiter | queueing token bucket | D-04 says fall back when rate-limited, so a non-blocking `createRateLimiter({limit:30, windowMs:60_000})` is enough |

**Installation:**
```bash
pnpm add @turf/boolean-point-in-polygon@7.4.0 @turf/helpers@7.4.0 @turf/simplify@7.4.0 @asteasolutions/zod-to-openapi@9.1.0 @scalar/api-reference-react@0.9.88
```

**Version verification (2026-11-10):** all five confirmed with `npm view`: turf 7.4.0 (modified 2026-08-03), zod-to-openapi 9.1.0 (2026-07-19), Scalar react 0.9.88 (2026-11-05). None has a `postinstall` script [VERIFIED: npm registry].

## Package Legitimacy Audit

`slopcheck` could not be installed: the permission layer denied `pip install slopcheck` in this session. Per the protocol every package below is therefore tagged `[ASSUMED]` for the slopcheck dimension, and the planner should add ONE `checkpoint:human-verify` task before `pnpm add` (a single task covering all five is enough, they are all named in the user-approved SPEC/STACK). Registry facts below were checked with `npm view` and the npm downloads API.

| Package | Registry | Age | Downloads | Source Repo | slopcheck | Disposition |
|---------|----------|-----|-----------|-------------|-----------|-------------|
| `@turf/boolean-point-in-polygon` | npm | 9 yrs (2017-10) | 6.1M/wk | github.com/Turfjs/turf | not run [ASSUMED] | Approved pending human-verify checkpoint |
| `@turf/helpers` | npm | 10 yrs (2016-07) | high (Turf core) | github.com/Turfjs/turf | not run [ASSUMED] | Approved pending checkpoint |
| `@turf/simplify` | npm | 10 yrs (2016-07) | high | github.com/Turfjs/turf | not run [ASSUMED] | Approved pending checkpoint |
| `@asteasolutions/zod-to-openapi` | npm | 4.5 yrs (2022-04) | 7.6M/wk | github.com/asteasolutions/zod-to-openapi | not run [ASSUMED] | Approved pending checkpoint |
| `@scalar/api-reference-react` | npm | 2.7 yrs (2024-03) | 1.05M/wk | github.com/scalar/scalar | not run [ASSUMED] | Approved pending checkpoint |

**Packages removed due to slopcheck [SLOP] verdict:** none (slopcheck did not run)
**Packages flagged as suspicious [SUS]:** none observed; no postinstall scripts on any package.

## Architecture Patterns

### System Architecture Diagram

```
                         (clerk / admin browser)                          (DSV IT system)
                                  |                                              |
            +---------------------+---------------------+                         | Bearer key
            v                     v                     v                         v
   /inbox (SSR+KPI)     /cmr/[id] Route check     /admin/integrations      /api/v1/*  (defineRoute auth:'api')
   AutoRefresh 30 s     tab (SSR + chips island)  /capture-links (+print)         |  rate limit per key
            |                     |                     |                         |  zod parse -> handler
            |                     v                     v                         |
            |          POST office/cmrs/[id]/route  office:admin handlers         |
            |          (rerun | override | reset)    (keys, webhooks, links)       |
            |                     |                     |                         |
            +---------------------+----------+----------+-------------------------+
                                             v
                          +------------------------------------+
                          | lib/route/check.ts (orchestrator)  |   OUTSIDE any transaction
                          |  input = order | extracted places  |
                          +--------+---------------------------+
                                   v
        geocode(place)  -> GeoCache (hit incl. cached "no result")  -> ORS /geocode/search/structured
                                   v
        route(from,to)  -> RouteProvider chain: [ors (if key + limiter + cache)] -> [fixture] -> [countries_only]
                                   v
        geometry -> sampleRoute(1 km) -> countryAt(per-part bbox + turf PIP) -> segments -> transit (>= 2 km, not start/end)
                                   v
        evaluateRoute(input, rulesData)  (PURE: R1-R7, F1-F4, date strings)  -> RouteCheckResult
                                   v
        mutate(cmrId, actor, ctx => { projection.routeCheck + routeVerdict, event route_checked|route_override })
                                   v
        +--------------- mutate() kernel (single writer, one tx) ----------------+
        | lock CmrRecord -> version? -> events (hash chain) -> projection patch  |
        | -> NEW: recompute Order.podStatus (lock Order row)                     |
        | -> NEW: enrich webhook data (dsvOrderId, origin, captureMoment,        |
        |         podStatus, podComplete, headSeq, headHash)                     |
        | -> WebhookDelivery rows (exact body once) -> jobs                      |
        +------------------------------+----------------------------------------+
                                       | commit
                                       v
              post-commit best-effort boss.send('webhook', {deliveryId, attempt:1})
              + 1-minute sweep re-enqueues overdue rows (lost jobs, stale claims)
                                       v
        pg-boss 'webhook' worker (localConcurrency 4)
          CAS claim (attempts = attempt-1) -> sign (fresh t) -> https.request with safe lookup, 10 s, no redirects
          -> tx{ WebhookAttempt row; delivery update; next boss.send(startAfter = schedule[attempt-1], retryLimit 0) }
                                       v
                              receiver (DSV system)
```

### Recommended Project Structure
```
lib/
├── route/
│   ├── rules.ts            # evaluateRoute (pure) + types
│   ├── sampler.ts          # sampleRoute, haversineKm (pure)
│   ├── borders.ts          # loadBorderIndex (per-part bbox), countryAt, segmentRoute (pure over an injected index)
│   ├── providers.ts        # RouteProvider interface, orsProvider, fixtureProvider, chain()
│   ├── ors.ts              # fetch wrappers (geocode, directions), error classification, limiter
│   ├── cache.ts            # RouteStore interface + Prisma impl (GeoCache, RouteCache)
│   ├── fixtures.ts         # load fixtures/routes/*.json, key by normalised place pair
│   ├── check.ts            # orchestrator: input -> RouteCheckResult (network outside tx)
│   ├── record.ts           # runRouteCheck(cmrId, trigger) -> mutate(); applyOverride(); resetOverride()
│   └── types.ts
├── webhooks/
│   ├── sign.ts             # signWebhook, parseSignature (pure)
│   ├── schedule.ts         # RETRY_SCHEDULE_S, nextDelay(attempt) (pure)
│   ├── ssrf.ts             # isBlockedIp, checkWebhookUrl, safeLookup (pure + node:dns)
│   ├── send.ts             # sendWebhook via node:https/http with lookup, timeout, no redirects
│   ├── dispatch.ts         # claim, send, record, schedule next (only writer of delivery updates)
│   └── events.ts           # EVENT_TYPES incl. reserved, payload zod schemas (feeds OpenAPI)
├── api/
│   ├── define-route.ts     # + auth: 'api'
│   ├── v1/
│   │   ├── auth.ts         # extract bearer, hashApiKey, requireApiKey
│   │   ├── keys.ts         # generateApiKey, hashApiKey (shared with prisma/seed.ts)
│   │   ├── cursor.ts       # encodeCursor/decodeCursor (pure)
│   │   ├── serialize.ts    # record/order/event serializers (allow-list, no meta/contact)
│   │   └── spec/           # zod schemas + registry.registerPath; imported by the openapi route only
├── cmr/
│   ├── pod.ts              # podComplete(record), derivePodStatus(records) (pure)
│   └── service.ts          # + enrichment, podStatus recompute, routeCheck projection, cmr.captured
├── office/
│   ├── kpi.ts              # berlinDayStart, medianMinutes (pure) + loadKpis(db)
│   └── inbox-query.ts      # + routeVerdict in INBOX_SELECT
app/
├── api/v1/**/route.ts      # thin handlers
├── api/v1/openapi.json/route.ts
├── api-docs/page.tsx + ApiDocs.tsx ('use client', next/dynamic ssr:false)
├── (office)/admin/integrations/page.tsx
├── (office)/capture-links/page.tsx  + [token]/print/page.tsx
fixtures/routes/*.json      # recorded, simplified
scripts/record-routes.ts    # pnpm routes:record
messages/{en,de,nl,pl}/route.json, captureSheet.json, admin.json   # nl/pl dirs are new
```

### Pattern 1: Provider chain with injected providers (D-03, D-04)
**What:** `RouteProvider = { name: 'ors'|'fixture'; route(req): Promise<ProviderRoute | null> }`. `chain(providers)` tries each in order; a thrown `ProviderUnavailable` (no key, limiter denied, 401/403, 429, 5xx, timeout, 2009/2010 no route) moves on; the final fallback is "no geometry", which the orchestrator turns into `countries_only`. The orchestrator receives `{ providers, store, borders, rules, now }` so unit tests inject fixtures and an in-memory store and never hit the network.
**When to use:** every route check (office and API).
**Key rules:**
- A provider failure is never cached; a successful "no geocode result" is (with a short TTL, 1 day) so an ORS outage cannot poison the cache.
- The fixture provider keys by the normalised place pair, `normalize(city)+countryIso2` of both places (reuse `normalize` from `lib/validation/match.ts`), not by `dsvOrderId`. This makes the fixture work for the stateless API too. Each fixture stores `from`/`to` coordinates so the fixture path needs no geocoding.
- Fixture JSON (committed):
```json
{ "schema": 1, "key": "antwerp|be>nuremberg|de", "orderIds": ["DSV-RD-2026-100001"],
  "provider": "openrouteservice", "profile": "driving-hgv", "recordedAt": "2026-11-12",
  "from": {"lat": 51.2, "lon": 4.4, "label": "..."}, "to": {"lat": 49.4, "lon": 11.1, "label": "..."},
  "distanceKm": 640.1, "durationH": 7.9,
  "ferry": false, "ferryKm": 0, "ferryBits": "waycategory&8",
  "geometry": {"type": "LineString", "coordinates": [[4.4,51.2], "..."]} }
```
- **The ferry flag must be stored next to the simplified geometry.** Douglas-Peucker drops the vertex indices that `extras.waycategory.values` refers to, so the flag (and `ferryKm`) must be computed from the FULL ORS response in the record script and written into the fixture and into `RouteCache`.
- Round coordinates to 5 decimals (about 1 m) and simplify with tolerance about 0.0003 degrees (about 30 m, well below the 50m Natural Earth border error). Add a unit test that fails if one fixture exceeds 150 KB or the folder exceeds 1.5 MB (real sizes are unknown until recorded, [ASSUMED] estimate: 2-4 points per km after simplification).
- `pnpm routes:record` needs the key (a `checkpoint:human-action` for the user). To keep the phase unblocked, give the script a `--synthetic` mode that builds waypoint polylines (clearly marked `"provider": "synthetic"`) so the pipeline, tests and demo run without a key; real recordings overwrite them. The record script must assert expectations loudly: Duisburg-Lille transit contains `BE`; Rotterdam-Leeds has `ferry: true` (the Eurotunnel shuttle is flagged by the same bit 8); abort the write if not.

### Pattern 2: ORS request and response (verified shape)
**Request** [CITED: giscience.github.io/openrouteservice docs, STACK.md]:
```
POST https://api.openrouteservice.org/v2/directions/driving-hgv/geojson
Authorization: <key>               (no "Bearer")
Content-Type: application/json
{ "coordinates": [[lon,lat],[lon,lat]],     // [lon, lat] order
  "extra_info": ["waycategory"],
  "instructions": false,
  "radiuses": [-1, -1] }                     // default snap radius is 350 m
```
- `radiuses: [-1,-1]` lifts the default 350 m snapping limit; forum reports say it usually works but not always (an internal cap exists) [ASSUMED]. Geocoded city centroids are often more than 350 m from a routable road, so without it error 2010 ("Could not find routable point within a radius of 350.0 meters") is likely.
- Do not send `geometry_simplify`: it is documented as incompatible with `extra_info` and returns an error in current versions [CITED: ask.openrouteservice.org thread on extra_info + geometry_simplify]. Simplify yourself with Turf.
- Response is a GeoJSON FeatureCollection: `features[0].geometry` (`LineString`), `features[0].properties.summary {distance (m), duration (s)}`, `properties.way_points`, `properties.extras.waycategory.values = [[fromIdx, toIdx, value], ...]` where the indices point into the geometry coordinate array, and `properties.extras.waycategory.summary` [CITED: ORS extra-info docs]. Note the request key is `extra_info`, the response key is `extras`.
- Ferry: `(value & 8) !== 0` (bit flag; bit 8 covers `route=ferry` AND `route=shuttle_train`, so Eurotunnel is flagged) [CITED: ORS waycategory docs]. Compute `ferryKm` by summing the haversine length of the index ranges with the bit set.
- Directions limit for driving profiles on the public API: 6,000 km [CITED: openrouteservice.org/restrictions via search; STACK.md].
- Errors: a missing key returns HTTP 401 with a Tyk-gateway body `{"error":"Authorization field missing"}` (observed live on 2026-11-10; note `error` is a string here, not ORS' `{error:{code,message}}`). Directions errors carry numeric codes (2004 limit exceeded, 2009 no route, 2010 point not found, 2099 internal) [CITED: ORS error-codes page]; the page does not document 429 behaviour, but the FAQ says the minutely limit returns 429 and remaining daily quota is in `x-ratelimit-remaining` / `x-ratelimit-reset` [CITED: ORS FAQ via search]. Treat 401/403/429/5xx/timeout as "provider unavailable", 404/400 with 2009/2010 as "no route" (go to the next provider, log once).
- Quotas (Standard): 2,000 directions/day and 40/min, 1,000 geocodes/day and 100/min [ASSUMED: STACK.md and a third-party listing; the plans page is JS-rendered and could not be read]. A full seeded-order pass is about 20 geocodes plus 10 routes, far below the quotas thanks to the caches.
- Timeouts: `AbortSignal.timeout(15_000)` for directions, 8 s for geocode. Keep the key in the `Authorization` header (not `api_key` in the URL) so it never reaches logs [ASSUMED that the geocode endpoint accepts the header as well; the docs show `api_key` for GET, test once with the real key].

**Geocode** (structured): `GET https://api.openrouteservice.org/geocode/search/structured?address=&postalcode=&locality=&country=BE&size=1` (Pelias clone; `country` accepts 2- or 3-letter codes) [CITED: ORS structured-geocoding docs]. Response is a Pelias GeoJSON FeatureCollection: `features[0].geometry.coordinates = [lon, lat]` and `properties {confidence, match_type, accuracy, layer, country_a (ISO alpha-3), label}` [ASSUMED from Pelias knowledge; the ORS pages fetched do not show a response sample, so record two live responses into a unit-test fixture on first contact].

### Pattern 3: Geocode acceptance rule (what "low confidence" means)
The seed orders use real cities with invented street names, so Pelias will often answer with a street, postcode or locality fallback and a mid confidence. A numeric confidence threshold of 0.6-0.8 would push every seeded order to `countries_only`, silently defeating FR-R-02/03. Recommended rule (constants in one file, [ASSUMED] to be tuned on first live responses):
- accept if there is a feature, its `country_a` matches the declared country (compare via an alpha-2 to alpha-3 map or pass `boundary.country`), and `layer` is `address`, `street`, `postalcode`, `locality`, `localadmin` or `venue`;
- reject (-> `countries_only`) on no feature, a country mismatch, a coarse layer (`country`, `macroregion`, `region`, `county`) or `confidence < 0.3`;
- store `geocodeQuality` (`address` | `street` | `locality`) in the result instead of failing. A locality centroid is a perfectly good truck route end point.

### Pattern 4: Single-pass sampler + per-part bbox index (verified)
Verified by experiment on the real `ne_50m_admin_0_countries.geojson` (1,617 polygon parts after dropping `-99`; 100k vertices; 15 MB heap; parse about 130 ms):
```ts
// lib/route/sampler.ts (pure)
export function sampleRoute(coords: [number, number][], stepKm = 1): { km: number; p: [number, number] }[] {
  if (coords.length === 0) return [];
  const out = [{ km: 0, p: coords[0]! }];
  let cum = 0, next = stepKm;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!, b = coords[i]!;
    const len = haversineKm(a, b);
    if (len === 0) continue;
    while (next <= cum + len) {
      const t = (next - cum) / len;
      out.push({ km: next, p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] });
      next += stepKm;
    }
    cum += len;
  }
  if (out[out.length - 1]!.km < cum) out.push({ km: cum, p: coords[coords.length - 1]! });
  return out;
}
```
- Index: one record per polygon part `{iso, bbox, poly}` (France's feature includes overseas territories, so a per-feature bbox is global and useless). `countryAt` tries the previous country first, then scans parts with a bbox prefilter. Measured: 287 km Duisburg-Lille route took 22 ms, 668 km Rotterdam-Leeds 16 ms; a 1,500 km route is well under 200 ms.
- Build the index at first use (lazy singleton), not at import. Memory is trivial (15 MB heap).
- **Edge cases found in the experiment (all must be unit tests with synthetic polylines):**
  1. *Coastal centroids can be outside their polygon at 50m*: Copenhagen's centre gave a 2 km `null` run at the start. Therefore the start and end countries must come from the declared `countryIso2` of the places, not from the first and last sample. Absorb any `null` run shorter than 2 km into the neighbouring segment.
  2. *A `null` run is not a ferry*: the Oresund bridge/tunnel produced a 21 km `null` run between DK and SE; the Channel crossing produced a 48 km run. Sea gaps are reported as `seaKm` for information only. `FERRY` (F2) comes from the ORS `waycategory` bit (stored as `ferry` in the route result and fixtures). Fallback when a route has no extras (e.g. a hand-built fixture): `ferry = (longest null run >= 10 km)` only if `ferry` is undefined, and mark it as inferred.
  3. *Transit rule*: a country is transit if it is not the start or end country and its summed km on the route is >= 2 km (SPEC 11.2). The 1 km sampler resolves this; border generalisation (hundreds of metres) is absorbed by the 2 km rule.
  4. *Order of segments* is kept so F1 (EU to non-EU transition) can look at consecutive significant countries: e.g. NL, BE, FR, GB gives FR to GB.
  5. *Do not use `@turf/along`*: 11.1 s for 1,459 calls on a 25k-vertex route (STACK.md measurement).
- Fixture accuracy: simplification only moves vertices by the tolerance; segment boundaries shift by at most that much. Compute `countries` from the simplified geometry in tests and assert against the recorded expectations in the record script.

### Pattern 5: `evaluateRoute` (pure) — contract
```ts
type RulesData = {
  parties: { iso2: string; inForceDate: string }[];   // from data/ecmr-parties.json
  euMembers: string[];
  euTransitOk: boolean;                               // env EU_TRANSIT_OK, injected
  checkedOn: string; rulesVersion: string; staleAfterDays: number; today: string; // YYYY-MM-DD, injected
  knownCountries: Set<string>;                        // loadIsoCountries(), injected
};
type RouteInput = {
  start: string; end: string;                         // declared iso2
  transit: { iso2: string; km: number | null }[];     // computed or overridden, in order
  ferry: boolean; transportDate: string;              // YYYY-MM-DD
  dangerousGoods: boolean; consigneeAcceptsDigital: boolean;
  route: { distanceKm: number | null; durationH: number | null; quality: 'routed' | 'countries_only'; overridden: boolean };
};
export function evaluateRoute(input: RouteInput, data: RulesData): RouteCheckResult
```
- Dates are compared as `YYYY-MM-DD` strings (lexicographic order equals date order); never create `Date` objects for rule logic (timezone-safe, matches CONTEXT "transport-date string logic").
- Party test: `party && party.inForceDate <= transportDate`. A start/end country that is a party with `inForceDate > transportDate` emits R2 (with the date) instead of R1; a non-party emits R1. Serbia: in force 2026-11-02, so 2026-10-30 gives R2 and PRINT_REQUIRED, 2026-11-16 gives none [VERIFIED: data/ecmr-parties.json, RS inForceDate 2026-11-02].
- Verdict = max over `DIGITAL_OK < PRINT_RECOMMENDED < PRINT_REQUIRED`. R3 outcome is DIGITAL_OK with a note unless `euTransitOk` is false (then PRINT_RECOMMENDED).
- Fail closed: a code missing from `knownCountries` or from both `parties` and `euMembers` is treated as non-party and non-EU: R1 for start/end, R4 for transit. Override input is validated against `knownCountries` at the boundary (422).
- F3 uses `today` (injected) minus `checkedOn`; the stale threshold comes from `data/route-rules-meta.json` `staleAfterDays` with env `RULES_STALE_DAYS` as an override. Use the OLDEST of the three `checkedOn` dates (parties 2026-10-30, EU 2026-11-02, rules meta 2026-11-02) for `dataVersion`/F3.
- Real data facts useful for tests: 42 parties, GB in force 2020-03-19 (so Rotterdam-Leeds is NL, GB with transit BE/FR: verdict DIGITAL_OK + R3 note for BE + CUSTOMS_BORDER (FR to GB) + FERRY), HU 2024-11-26, AT 2024-11-04, BE absent (`signedNotRatified`).
- Result carries `reasons[]` with `{ruleId, outcome, params, basis, sourceUrl}`; the message text is NOT stored, the UI renders `route.reasons.<ruleId>` from next-intl with `params` (the English `message` for the API can be produced from the same catalogue's EN file or a small constant map). Source URLs come from `data/route-rules-meta.json` sources.
- Do not hard-code country lists in logic: tests pass fixed lists as data.

### Pattern 6: Kernel changes (all inside `lib/cmr/service.ts` and `kernel-types.ts`)
1. **`ProjectionPatch` + `projectionData`**: add `routeCheck?: unknown` (nullable JSON like `extraction`) and `routeVerdict?: string | null` (new inbox projection column; selecting a JSON sub-field is not possible with Prisma and the inbox must not load the whole result).
2. **Route check write**: `runRouteCheck(cmrId, trigger)` does all network work first, then `mutate(cmrId, actor, ctx => plan, { eventKey })` with `events: [{type:'route_checked', payload:{trigger, verdict, quality, provider, countries, ferry, dataVersion, resultSha256}}]` and `projection: {routeCheck, routeVerdict}`. No version, no webhook. `route_checked` does NOT touch `reviewStatus` and must not trigger `decideInTx` (it is advisory; `valuesChanged` is unaffected). Skip the write when the new result equals the stored one apart from `evaluatedAt`. Event key for automatic triggers: `route:<cmrId>:<orderId|none>`; manual Re-run has no key (each click is an audited event).
3. **Where to trigger (D-05)**: (a) in `extractHandler` after `runExtraction` returns `done`, if the record now has an order (inline, errors logged and swallowed, never fails extraction); (b) in the hand-link route handler after the commit via `after()` from `next/server` (stable since Next 15.1; works in Route Handlers on `next start`) so the clerk is not blocked by ORS; (c) Re-run: awaited, returns the result. All three call the same function. Network I/O must never run inside `mutate()` (kernel rule).
4. **Override (D-08)**: `route_override` event `{transit: [...], reason, previous: [...] | null}` plus projection `routeCheck` recomputed with `route.overridden = true` and `override = {transit, reason, by, at}` stored inside `routeCheck` so a later Re-run keeps it until "Reset to computed" (which writes a `route_override` event with `transit: null`). See Open Question 1 about "new version".
5. **Outbox enrichment (FR-X-02, D-14)**: after `appendEventsTx` the kernel knows the patched state. Build `base = {cmrId, publicId, reviewStatus, stage, orderId, dsvOrderId, origin, captureMoment, podStatus, podComplete, flagCodes, headSeq, headHash}` from `{...record, ...patch}`; merge so computed keys win and caller extras (`reason`, `decidedBy`, `flags`) survive. Today callers pass `{cmrId, publicId, reviewStatus, stage, orderId, flags}` and the kernel does `JSON.stringify({id, type, occurredAt, data})` per subscription; keep that body shape. The existing assertion in `tests/integration/mutate-outbox.test.ts` (`body.data toEqual {publicId, city}`) will fail and must become `toMatchObject`.
6. **`podStatus`**: pure `derivePodStatus(linkedRecords)` in `lib/cmr/pod.ts`: `APPROVED` if any linked record is a delivery proof (`captureMoment === 'DELIVERY_POD'`; Phase 3 adds digital `stage === 'DELIVERED'`), `reviewStatus === 'APPROVED'` and has no blocking flag; `CAPTURED` if any such record exists and is not `REJECTED`; else `NONE`. `podComplete(record)` = delivery proof with `pipelineState === 'DONE'` and `POD_INCOMPLETE` absent from `flagCodes`. Recompute inside `mutate()` for the old and the new `orderId` whenever the patch touches `orderId`, `reviewStatus` or `flagCodes`. **Lock the Order row(s) `FOR UPDATE` in id order before recomputing**, otherwise two CMRs of one order mutating concurrently each compute from a stale view (the kernel only locks one CmrRecord). Approving a PICKUP capture must leave `podStatus` unchanged (that is the whole point of FR-X-02).
7. **`cmr.captured`**: `createCmr` runs outside `mutate()`; write its outbox rows through the same helper inside its transaction (no pg-boss needed). `cmr.extracted` is added in `runExtraction` next to the existing `needs_review` hook (same transaction, `extracted` event). `cmr.flagged` has no SPEC definition: recommended = emitted when a record's flag codes gain a code of severity warn or block compared with the stored `flagCodes`, EXCLUDING the initial extraction (which already sends `needs_review` with the flags) and the `reopened` path; also from `failExtraction`. Needs a one-line decision in SPEC 24.11.
8. **API actor (D-13)**: the guard `if (actorInput.kind !== 'office_user')` currently throws on any approval by another actor (SPEC 24.4). Change the allowed set to `office_user | api_client` with a unit test that `field_user` and `system` are still refused and `api_client` can approve and cannot bypass block flags (`approveRecord` already checks `hasBlockFlag`). `approveRecord`/`rejectReason` take a `Reviewer {username, kind?}`; for API keys use `{kind:'api_client', label: apiKey.name}` (resolved to a pseudonymous `ActorProfile`, `ChainActor.kind = 'api_client'` already exists in `lib/audit/types.ts`). Keep `decidedBy: 'office'` (the enum is `system | office` and `decideInTx` stickiness relies on it: meaning "a human/authorised decision"); put `by: 'api'` in the event payload.
9. **Guard test** (`tests/unit/kernel-guard.test.ts`): the regex forbids `webhookDelivery.<write>` everywhere except the kernel. The dispatcher must update deliveries, so: forbid `create*` for `webhookDelivery` outside the kernel (unchanged) but allow `update` in `lib/webhooks/dispatch.ts` only (add it to a second allow-list). Add `webhookAttempt` to the pattern (create only in `dispatch.ts`). Keep the "pattern catches the forbidden calls" self-test updated.

### Pattern 7: Webhook dispatcher on pg-boss 12 (verified against shipped types)
- Queue facts [VERIFIED: node_modules/pg-boss/dist types and plans]: `createQueue` on an existing queue does NOT change its options; the `webhook` queue already exists with `expireInSeconds: 30` and the default `retryLimit: 2` and `retryDelay: 0`. So pass `retryLimit: 0` on every `boss.send` (SendOptions = JobOptions & QueueOptions) and/or call `boss.updateQueue('webhook', {retryLimit: 0, expireInSeconds: 30})` on boot. `startAfter` accepts seconds (number), an ISO string or a Date. `Job` has `retryCount` and `signal`. Default `retentionSeconds` is 14 days, enough for a 1,920 s delay.
- Job payload: `{deliveryId, attempt}` where `attempt` is the 1-based number this job represents.
- Handler (never throws for HTTP outcomes, so pg-boss never retries on its own):
  1. **CAS claim**: `UPDATE "WebhookDelivery" SET attempts = $attempt, "lastAttemptAt" = now() WHERE id = $id AND attempts = $attempt - 1 AND "deliveredAt" IS NULL AND "failedAt" IS NULL RETURNING ...`; zero rows means a duplicate or stale job: complete and skip. This makes a duplicate job (post-commit send plus sweeper) harmless.
  2. Inactive or deleted subscription: close the delivery (`failedAt`, `lastError: 'subscription inactive'`), no send.
  3. Re-run the SSRF URL check, then send the stored `body` string verbatim.
  4. In one Prisma transaction: insert a `WebhookAttempt {deliveryId, attemptNo, at, durationMs, status, error}`, update the delivery (`deliveredAt` on 2xx, else `lastStatus`, `lastError`, `nextAttemptAt`, or `failedAt` after the last attempt), and `boss.send('webhook', {deliveryId, attempt: attempt+1}, {startAfter: SCHEDULE[attempt-1], retryLimit: 0, db: fromPrisma(tx)})` (S1 spike passed: `fromPrisma(tx)` commits and rolls back with the transaction).
- Schedule: `RETRY_SCHEDULE_S = [60,120,240,480,960,1920]`; 1 initial attempt + 6 retries = 7 attempts; after attempt n fails (n = 1..6) the next job uses `SCHEDULE[n-1]`; after attempt 7 the delivery is closed as failed. Total tail about 63 minutes. `nextDelay(attempt)` is a pure function and unit-tested.
- Enqueueing: `mutate()` must keep working while pg-boss cannot start (WR-06), so the kernel does NOT send the first job inside the transaction. Instead `mutate()` returns the created delivery ids and the caller side (`service.ts` wrapper) does a post-commit best-effort `boss.send(... attempt: 1)`; the existing 1-minute `sweep` job additionally re-enqueues rows with `deliveredAt IS NULL AND failedAt IS NULL AND nextAttemptAt < now() - interval '2 minutes'` as attempt `attempts + 1` (lost job, crash after claim). The CAS makes both paths safe. Worst-case first-delivery latency is about 1 minute when the post-commit send fails.
- Worker registration: `start.ts` registers every queue with `localConcurrency: 1`; give `webhook` `localConcurrency: 4` so one slow receiver does not stall others. The HTTP timeout must stay below the queue `expireInSeconds` (30): use 10 s total.
- **Sign at send time, not at outbox time.** `t` is taken when each attempt is sent; the body (and its event `id`) stays identical across attempts. A retry 30 minutes later signed with the original timestamp would fail any receiver that applies a replay tolerance (usually 5 minutes). Receivers dedupe on `body.id` and order by `data.headSeq`; document at-least-once, unordered delivery.
- Headers: `Content-Type: application/json`, `User-Agent: CMR-Flow-Webhook/1`, `X-CMR-Signature: t=<unix>,v1=<hex>`, `X-CMR-Event`, `X-CMR-Event-Id`, `X-CMR-Delivery` (delivery id). `v1 = HMAC_SHA256(secret, t + "." + body)` hex [CITED: SPEC §13].
- Secrets: generate `whsec_` + 32 random bytes base64url; shown once in the create response; stored in plaintext in `WebhookSubscription.secret` because HMAC needs the key (hashing is impossible). State this limit in `docs/`.
- Reading responses: keep at most the first 1 KB for `lastError`; `res.destroy()` beyond that. Never follow redirects: a 3xx is a failed attempt.

### Pattern 8: SSRF guard (verified by experiment)
```ts
// lib/webhooks/ssrf.ts
const bl = new net.BlockList();   // 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.0.2/24,
                                  // 192.168/16, 198.18/15, 198.51.100/24, 203.0.113/24, 224/4, 240/4 (ipv4);
                                  // ::/128, ::1/128, fc00::/7, fe80::/10, ff00::/8, 2001:db8::/32, 64:ff9b::/96 (ipv6)
export const isBlockedIp = (ip: string) => !net.isIP(ip) || bl.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');
export function safeLookup(hostname, options, cb) {          // passed as `lookup` to https.request
  dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return cb(err);
    if (addrs.length === 0 || addrs.some((a) => isBlockedIp(a.address))) return cb(Object.assign(new Error('SSRF_BLOCKED'), { code: 'SSRF_BLOCKED' }));
    options.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family);
  });
}
```
Tested results: `127.0.0.1`, `10.x`, `169.254.169.254`, `172.31.x`, `192.168.x`, `::1`, `fe80::1`, `fd00::1`, `::ffff:127.0.0.1`, `::ffff:7f00:1`, `::ffff:169.254.169.254`, `0.0.0.0`, `100.64.0.1` blocked; `172.32.0.1`, `8.8.8.8`, `2606:4700::1111`, `::ffff:8.8.8.8` allowed [VERIFIED: ran locally on Node 24.22]. `new URL()` normalises `http://2130706433/` and `http://0x7f.1/` to `127.0.0.1`.
- **Gap found:** Node does NOT call `lookup` for an IP-literal URL. `https://127.0.0.1:port` connected straight through a `safeLookup` that blocked `localhost`. So `checkWebhookUrl(url)` must (1) require `https:` (or `http:` only for `localhost`/`127.0.0.1`/`[::1]` when `NODE_ENV` is `development` or `test`, injected as `allowLocal`), (2) reject credentials in the URL, (3) when the hostname is an IP literal (strip brackets from IPv6), classify it with `isBlockedIp` directly, (4) trim a trailing dot from the hostname, and (5) rely on `safeLookup` bound to the socket for DNS names (no TOCTOU: the checked address is the connected address). A registration-time `dns.lookup` is only for early feedback.
- Redirects: `https.request` never follows them, so there is nothing to disable; treat 3xx as failure.
- Playwright runs `next start` with `NODE_ENV=production`, where the localhost exemption is off: cover the delivery path with Vitest integration tests (NODE_ENV=test) and a local `http.createServer` receiver, not with Playwright.

### Pattern 9: API v1 wrapper, keys, pagination, OpenAPI
- **Auth mode `'api'`** in `defineRoute`: parse `Authorization: Bearer <key>` (case-insensitive scheme), `sha256Hex(key)`, `prisma.apiKey.findUnique({where:{hash}})`, reject if missing or `revokedAt` set: `ApiError(401, 'UNAUTHENTICATED', ..., undefined, {'WWW-Authenticate': 'Bearer'})` (`ApiError` already supports extra headers). Do not accept the office session cookie on `/api/v1` and do not run the Origin/CSRF check (non-browser clients, no ambient credentials). Pass `apiKey: {id, name}` in `HandlerArgs`. Update `lastUsedAt` at most once a minute per key (cheap write, skip the transaction).
- Keys: `cmr_` + 32 random bytes base64url (256-bit), stored as `sha256` hex in `ApiKey.hash` (unsalted sha256 is appropriate for a high-entropy random secret; no slow KDF needed) [ASSUMED standard practice]. Store a non-secret `prefix` (first 8 characters) for the admin list. Move `hashApiKey` from `prisma/seed.ts` into `lib/api/v1/keys.ts` so seed and auth share it.
- Rate limits with the existing `createRateLimiter`: `api:<keyId>` 120 requests/min; failed-auth limiter 30/min keyed by `clientIp(request)` only when it is defined (the repo policy: never a shared `unknown` bucket); 429 with `Retry-After` via `ApiError`'s headers. A limiter per route group, instantiated at module scope.
- **Cursor (recommended, discretionary):** order by `(updatedAt asc, id asc)`; cursor = base64url(JSON `{t: updatedAt ISO ms, id}`); `since` = `updatedAt >= since`. This is a changes feed: pollers resume without gaps and `approved since X` works. Keyset where clause: `OR: [{updatedAt: {gt: t}}, {updatedAt: t, id: {gt: id}}]`; `Timestamptz(3)` round-trips exactly through JS `Date`. Add `@@index([updatedAt, id])`. Response `{items, nextCursor | null}`; `limit` default 50, max 100 (zod `coerce`). Caveat: Prisma's `@updatedAt` only moves on Prisma writes, which is the case for every writer here (the kernel); document it.
- Filters: `status` (reviewStatus), `flag` (`flagCodes has`), `origin`, `dsvOrderId` (resolve to order id; SPEC calls it `orderId`, expose `dsvOrderId` because that is the only id DSV knows), `since`.
- **Serializers are allow-lists.** Never spread a Prisma row. `GET /cmrs/{id}` returns current fields (parsed with `cmrFieldsSchema`), flags, `routeCheck`, match, `currentVersion` + `dataHash`, `headSeq`/`headHash`, file list `{id, kind, page, mime, sha256, bytes}`. It must NOT include `meta` (driver name, attestation actorName), `extraction.raw`, driver contact, `statusToken`, tokens, or ActorProfile labels (SPEC 24.8 "never in the public API"; an integration test greps the serialized output). Events return `actor: {ref, kind}` only.
- Files: `GET /cmrs/{id}/files/{fileId}` must verify `file.cmrId === id` (the existing office file route does not) and return `Content-Type` from the stored mime, `X-Content-Type-Options: nosniff`, `Content-Disposition: attachment`, plus `ETag: "<sha256>"`.
- Verify: map `ChainVerdict` to `{valid, brokenAtSeq, versionsValid, filesValid, headValid, anchorsValid, entries, headHash, failures[]}` (superset of SPEC §13).
- `approve`/`reject`: reuse `approveRecord`/`rejectRecord` with the API reviewer; error codes already exist (`NOT_REVIEWABLE` 409, `BLOCKING_FLAGS` 422, `REASON_REQUIRED` 422).
- `POST /orders` upsert by `dsvOrderId` (zod: strict, bounded arrays; writes `Order`, which the guard does not restrict; it must not touch `podStatus`). `POST /webhooks`/`GET`/`DELETE` share the admin page's service functions.
- `POST /cmrs` (create Module A draft) and `GET /cmrs/{id}/pdf` need Phase 3 code (no PDF renderer exists, no digital draft creation). Recommended: register them in OpenAPI with `x-status: planned` and answer `501 NOT_IMPLEMENTED` in the standard error shape (Open Question 3).
- **OpenAPI:** one zod source of truth. Put request/response/error schemas in `lib/api/v1/spec/*.ts` that import only `zod` (so the document can be generated without a database or env), register paths with `registry.registerPath`, and serve `GET /api/v1/openapi.json` from a route that imports only the spec modules (`export const dynamic = 'force-static'`). Handlers import the same schemas for parsing. Add a contract test: every `app/api/v1/**/route.ts` method has a registered path (scan the filesystem and compare), and the generated document validates structurally (3.1, `servers: [{url:'/api/v1'}]`, `bearerAuth` scheme, shared `Error` schema, reserved events under `webhooks` via `registry.registerWebhook`, which I verified emits an OpenAPI 3.1 `webhooks` map).
- zod-to-openapi quirks verified with 9.1.0 + zod 4.6.7: `z.coerce.number()` in a query schema renders `integer` with min/max/default; `.transform()` renders the input type; `z.discriminatedUnion` renders `oneOf`; `z.date()` renders `date-time`; `.nullable()` renders `type: [X, "null"]`; **`z.preprocess` renders `type: ["number","null"]` (wrong): do not use `preprocess` in API-facing schemas, use `z.coerce`**; use `.meta({description, example})` for docs.
- **Scalar:** `app/api-docs/page.tsx` renders a small client component that loads `ApiReferenceReact` through `next/dynamic(..., {ssr:false})` and imports `@scalar/api-reference-react/style.css`. The package is a client-side Vue wrapper, untested on SSR [CITED: scalar.com React integration page]. Configuration (all keys verified present in the installed 0.9.88 types): `{ url: '/api/v1/openapi.json', withDefaultFonts: false, telemetry: false, hideClientButton: true, persistAuth: false }`. `withDefaultFonts: false` avoids a request to `fonts.scalar.com`; the bundle contains hard-coded `proxy.scalar.com`/`api.scalar.com` URLs that are only used when a proxy/agent feature is enabled, so do not set `proxyUrl` (same-origin "try it" needs no proxy). There is no `agent` key in the 0.9.88 config types, so do not set one.
- **CSP:** `next.config.ts` currently has no CSP (only `nosniff` and `Referrer-Policy`); CSP is Phase 4 (NFR-06). To keep `/api-docs` working when it arrives, record the requirement in the plan: `script-src 'self' 'unsafe-inline'` (Next's no-nonce recipe, [CITED: nextjs.org CSP guide]), `style-src 'self' 'unsafe-inline'`, `connect-src 'self'`, `img-src 'self' data: blob:`, `font-src 'self'`. No `unsafe-eval` string was found in the Scalar standalone bundle [ASSUMED for the React bundle: verify in a browser with the CSP header on]. Who may open `/api-docs` and the JSON: public (documentation only, DSV IT staff are not office users); the "Authorize" box takes a Bearer key.

### Pattern 10: KPI strip and 30 s refresh
- `berlinDayStart(now: Date): Date` (pure, `Intl.DateTimeFormat` with `timeZone: 'Europe/Berlin'`, `longOffset`), tested: 2026-11-10T00:30Z gives 2026-11-09T23:00Z, DST days 2026-03-29 (23 h day) and 2026-10-25 (25 h day) give the correct local midnights [VERIFIED: ran locally, see code example]. SQL alternative if preferred: `date_trunc('day', now() AT TIME ZONE 'Europe/Berlin') AT TIME ZONE 'Europe/Berlin'` [CITED: PostgreSQL docs; not run, no database was reachable here].
- Records today: `count` where `capturedAt >= start`. Median: fetch `capturedAt, decidedAt` for `reviewStatus = 'APPROVED' AND decidedAt >= start` (a handful of rows) and compute the median in a pure `medianMinutes()` (even count averages the two middle values; empty gives `null`, UI shows "No approvals yet today"). `decidedAt` is set on approve and cleared on reopen, so a re-approved record uses its latest approval.
- Open reviews by flag: `SELECT f AS code, count(*)::int AS n FROM "CmrRecord", unnest("flagCodes") AS f WHERE "reviewStatus" = 'NEEDS_REVIEW' GROUP BY f ORDER BY n DESC` (cast to `int`: Postgres `count` is bigint and Prisma returns `BigInt`, which breaks JSON serialisation). Chip links to `/inbox?flag=<CODE>` (the existing filter already supports `flag`). Add a "No flag" count from `cardinality("flagCodes") = 0` if wanted.
- Refresh: a client component `<AutoRefresh intervalMs={30000} />` calling `router.refresh()` from `next/navigation`; Next re-renders Server Components and merges the payload without losing client state or scroll [CITED: nextjs.org useRouter docs]. Pause while `document.visibilityState === 'hidden'` and refresh once on `visibilitychange` to visible. Put both the KPI strip and the table in the one server page so a single refresh updates both. Playwright can test it with `page.clock` (install, fast-forward 30 s) [ASSUMED API available in 1.64].

### Pattern 11: QR sheet (FR-O-05)
- Server side: `QRCode.toString(url, {type:'svg', errorCorrectionLevel:'M', margin:4})` returns a self-contained SVG string (about 2.4 KB). For the real capture URL (`APP_BASE_URL + '/s/' + 43-char token`, 75 characters) the symbol is QR version 5, 37 modules, `viewBox` 45 units including the quiet zone [VERIFIED: ran locally]. Render with `width: 110mm` (about 2.4 mm or 9.2 px per module at 96 dpi, above the 8 px floor in D-16) via `dangerouslySetInnerHTML` on a string generated from our own token (no user HTML). SVG scales crisply in print; no data URL needed.
- Four languages on one page regardless of the viewer's locale: **do not use `getTranslations({locale, namespace})`**: `i18n/request.ts` ignores the requested locale and always reads the cookie, so all four blocks would show the cookie language. Use `createTranslator({locale, messages: loadMessages(locale), namespace: 'captureSheet'})` from `next-intl` (works in plain Node, verified) with `loadMessages` from `i18n/request.ts`. Create `messages/nl/captureSheet.json` and `messages/pl/captureSheet.json` (new directories; `loadMessages` deep-merges over EN so the other namespaces still fall back). Machine translation spot-checked is the stated policy (SPEC 24.3).
- Print: add Tailwind `print:hidden` to the Sidebar `<aside>` and the skip link, `print:p-0` on `<main>`, and in `globals.css` `@media print { @page { size: A4 portrait; margin: 12mm } }`; the sheet container uses `break-inside-avoid` and fixed mm sizes; a client "Print" button is `print:hidden`. One A4 page: label as heading, QR, four 2x2 instruction blocks, three steps each.
- Revoke: `CaptureLink` has no `revokedAt` (only `expiresAt`). Add `revokedAt` and one helper `isCaptureLinkUsable(link, now)` used by the three places that check a link today (`app/api/internal/captures/route.ts`, `app/api/internal/capture-links/[token]/route.ts`, the seed/demo reset). The label is already attached to records through `CmrRecord.captureLinkToken`; show it on the record page and inbox by joining the link (a deleted link would lose the label, so revoke, never delete). Role: SPEC FR-O-01 says capture QR codes are admin, ROADMAP criterion 3 says a clerk can open the printable sheet: recommended clerk view and print, admin create and revoke (Open Question 2).

### Anti-Patterns to Avoid
- **Network inside `mutate()`**: ORS, geocode and webhook sends all happen outside; only the result is written inside.
- **Hashing or logging the ORS key**: send it in the `Authorization` header; add `authorization` to nothing new because pino already redacts it, but never log request headers of outbound calls.
- **Storing full route geometry in `CmrRecord.routeCheck`**: keep the result small (countries, km, flags, verdict, provenance); geometry lives in `RouteCache` and fixtures.
- **Using the first/last sample as start/end country**, **treating `null` runs as ferries**, **a numeric geocode confidence cut-off**, **signing a webhook once at outbox time**, **trusting DNS-only SSRF checks**.
- **A second writer of `CmrRecord`/`AuditEvent`/`WebhookDelivery` creates** outside the kernel (guard test).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| IP range classification for SSRF | CIDR regexes/bit math | `node:net` `BlockList` | Handles IPv4-mapped IPv6 correctly (verified); less error-prone |
| HMAC and constant-time compare | custom hash code | `node:crypto` `createHmac`, `timingSafeEqual` | Standard primitives |
| Point-in-polygon | own ray casting | `@turf/boolean-point-in-polygon` | Edge cases (holes, boundary) already handled; fixed decision |
| Douglas-Peucker | own simplifier | `@turf/simplify` | SPEC FR-R-02 names it |
| OpenAPI document | hand-written JSON | `@asteasolutions/zod-to-openapi` | Single source with the zod parsers |
| API docs UI | custom page | Scalar React | Bundled, no CDN |
| QR code | own encoder | `qrcode` (installed) | Already a dependency; SVG output |
| Webhook retry timing | pg-boss `retryBackoff` | app schedule via `startAfter` per attempt | jittered backoff conflicts with the fixed schedule (SPEC 13) |
| Locale-specific text for four languages in one page | `getTranslations({locale})` | `createTranslator` + `loadMessages` | the request config ignores the locale argument |
| Canonical JSON for result hash | sort keys by hand | `canonicalJson`/`sha256Hex` from `lib/audit/canonical` | Same function as the chain |

**Key insight:** every piece of risky logic in this phase (what is a party on a date, which address is private, when to retry, what is "today") is a few lines of pure code; the risk is in wiring them into the kernel and the queue without creating a second writer or a network call inside a transaction.

## Runtime State Inventory

Not a rename/refactor phase, but it changes stored data and queue state. Explicit answers:

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | `WebhookDelivery` rows written by the Phase 1 kernel have `payload`/`body` without `podStatus`, `dsvOrderId`, `origin`, `captureMoment`, `podComplete` (only exist if a subscription existed; none is created by the seed) | None for old rows (immutable bodies are never re-serialised); new rows use the enriched shape. `Order.podStatus` is `NONE` for all seeded orders and for any records already captured on the Render demo DB: a one-off `recomputePodStatus` over linked records in the migration seed step or demo reset |
| Live service config | pg-boss `webhook` queue already exists in the deployed DB with default `retryLimit: 2` | `updateQueue('webhook', {retryLimit: 0})` on boot and `retryLimit: 0` on every send |
| OS-registered state | None: verified, no scheduler or pm2 involvement (Render web service) | None |
| Secrets/env vars | New: `ORS_API_KEY` (Render `sync: false`), optional `EU_TRANSIT_OK`, `RULES_STALE_DAYS`, existing `SEED_API_KEY` for the demo key | Add to `lib/env.ts` schema, `.env.example`, `render.yaml`, `docs/DEPLOY.md` |
| Build artifacts | `generated/prisma` must be regenerated after the migration (`prisma generate` runs in `postinstall`/`build`) | Run `pnpm db:migrate` then `prisma generate` locally; Render runs `migrate deploy` in the start command |

## Common Pitfalls

### Pitfall 1: The kernel guard test blocks the dispatcher
**What goes wrong:** `tests/unit/kernel-guard.test.ts` forbids `webhookDelivery.create|update|...` everywhere outside `lib/cmr/service.ts`; the dispatcher's delivery updates fail the test.
**How to avoid:** extend the guard deliberately: `create*` stays kernel-only, `update` allowed only in `lib/webhooks/dispatch.ts`, add `webhookAttempt`. Update the self-test list.
**Warning signs:** the guard test fails right after adding the dispatcher.

### Pitfall 2: API approvals are refused by the kernel
**What goes wrong:** `mutate()` throws "only an office user may approve" for `actorInput.kind !== 'office_user'`, so `POST /api/v1/cmrs/{id}/approve` returns 500.
**How to avoid:** allow `api_client` explicitly with unit tests for each actor kind (field_user and system still refused). Block flags remain enforced by `approveRecord`.

### Pitfall 3: Outbox enrichment breaks the Phase 1 test
`tests/integration/mutate-outbox.test.ts` asserts `body.data` equals exactly the caller's object. Update it to `toMatchObject` and add assertions for the new keys.

### Pitfall 4: `createQueue` does not update an existing queue
The `webhook` queue exists on Render with default `retryLimit: 2`. A thrown error (or crash) would be retried by pg-boss on its own schedule on top of the app schedule. Send with `retryLimit: 0`, call `updateQueue` on boot, and make the handler swallow HTTP failures.

### Pitfall 5: Retry signed with the original timestamp
Receivers that enforce a 5-minute tolerance reject retries that arrive up to an hour later. Sign at send time; keep the body (and `id`) fixed.

### Pitfall 6: "Every attempt in the delivery log" is impossible with one counter
`WebhookDelivery` has `attempts` and `lastStatus` only. Add a `WebhookAttempt` table (and `failedAt`, `lastError`, `lastAttemptAt` on the delivery). Without it criterion 5 cannot be shown in the admin page.

### Pitfall 7: Numeric geocode confidence rejects invented streets
Seed addresses are invented in real cities. A strict confidence threshold degrades all ten orders to `countries_only`. Use the acceptance rule in Pattern 3 and record two real responses as a unit fixture on first contact.

### Pitfall 8: Caching a provider failure as "no result"
A 429 or timeout cached as a null geocode makes the check wrong for 7 days. Cache only successful responses (including real empty results, short TTL); never cache thrown errors.

### Pitfall 9: Sea gaps are not ferries; coastal points can be outside polygons
Oresund (21 km) and Channel (48 km) both produce `null` runs. Ferry flag from `waycategory & 8` only. Start/end countries from the declared places; absorb `null` runs under 2 km.

### Pitfall 10: Fixtures lose the ferry information
After simplification the `waycategory` indices no longer match. Compute `ferry`/`ferryKm` from the full response in the record script and store them in the fixture and `RouteCache`.

### Pitfall 11: IP literals skip the DNS hook
Verified: `http://127.0.0.1:port` connected through a `lookup` that blocked `localhost`. Check IP-literal hosts explicitly (Pattern 8). Test with `127.0.0.1`, `[::1]`, `[::ffff:7f00:1]`, `169.254.169.254`, decimal `2130706433`, a `localhost.` trailing dot, and a hostname resolving to a private address (inject a fake `dns.lookup`).

### Pitfall 12: Production-only behaviours in tests
Playwright runs `NODE_ENV=production`; the SSRF dev exemption is off and `SESSION_SECRET` is required. Test delivery in Vitest integration (`NODE_ENV=test`).

### Pitfall 13: `podStatus` race and wrong trigger
Two CMRs of one order mutating concurrently recompute from stale rows unless the Order row is locked; approving a PICKUP capture must not set `APPROVED`. Lock orders `FOR UPDATE` in id order; test both.

### Pitfall 14: Four-language sheet shows one language
`getTranslations({locale})` with the current `getRequestConfig` returns cookie-locale messages. Use `createTranslator`. Test: the rendered sheet contains a known string from each of EN, DE, NL, PL.

### Pitfall 15: Print page still shows the sidebar
The `(office)` layout wraps every page with `<Sidebar>` and `px-8` padding. Add `print:` utilities to the layout/sidebar or the A4 sheet will be two thirds of a page.

### Pitfall 16: OpenAPI generation pulls in the app
If the spec modules import `lib/env` or Prisma, `openapi.json` fails at build or needs a database. Keep `lib/api/v1/spec/*` zod-only. Avoid `z.preprocess` (wrong output), exotic types (zod-to-openapi throws `UnknownZodTypeError`).

### Pitfall 17: Leaking personal data through the API
`CmrRecord.meta` holds the driver's typed name; `DriverContact` must never join the API. Use allow-list serializers and an integration test that greps responses for `actorName`, `contact`, `statusToken`, `extraction`.

### Pitfall 18: File endpoint without record scoping
The office file route looks files up by `fileId` only. The API route must check `file.cmrId === params.id`, else any valid key can read any file by guessing ids (low risk with cuids, still wrong).

### Pitfall 19: `count(*)` BigInt in raw SQL
`$queryRaw` returns `BigInt` for `count(*)`; `NextResponse`/JSON serialisation and React props fail. Cast `::int`.

### Pitfall 20: Render Free behaviour for the demo
The service sleeps after 15 minutes idle (keep-alive pinger exists), and pg-boss jobs (webhook retries, sweep) only run while it is awake; a retry due at minute 32 after a sleep runs on wake-up. The free Postgres expires 2026-12-03 (created 2026-11-03): recreate before the demo. A webhook receiver for the demo must be public https (use a public request catcher), because localhost is blocked in production by design.

### Pitfall 21: `ORS_API_KEY` absent in tests and e2e
`env.ts` has no `ORS_API_KEY`. Add it as optional; without it the chain must go straight to fixtures/`countries_only` with no outbound call. Unit tests inject providers; e2e runs without a key and must show a fixture-derived verdict for seeded orders.

## Code Examples

### Berlin day start (verified output on Node 24.22)
```ts
// lib/office/kpi.ts (pure)
const TZ = 'Europe/Berlin';
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const offFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset', hour: '2-digit' });
function offsetMin(d: Date): number {
  const v = offFmt.formatToParts(d).find((x) => x.type === 'timeZoneName')!.value; // "GMT+01:00"
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(v);
  return m ? (m[1] === '-' ? -1 : 1) * (+m[2]! * 60 + +m[3]!) : 0;
}
export function berlinDayStart(now: Date): Date {
  const [y, m, d] = dayFmt.format(now).split('-').map(Number) as [number, number, number];
  const utcMidnight = Date.UTC(y, m - 1, d);
  let guess = utcMidnight - offsetMin(new Date(utcMidnight)) * 60000;
  guess = utcMidnight - offsetMin(new Date(guess)) * 60000; // second pass picks the offset valid at local midnight
  return new Date(guess);
}
// 2026-11-10T00:30Z -> 2026-11-09T23:00Z ; 2026-03-29T12:00Z -> 2026-03-28T23:00Z ; 2026-10-25T12:00Z -> 2026-10-24T22:00Z
```

### Signature and retry schedule
```ts
// lib/webhooks/sign.ts
import { createHmac, timingSafeEqual } from 'node:crypto';
export const signWebhook = (secret: string, t: number, body: string) =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
export function verifyWebhook(secret: string, header: string, body: string, nowS: number, toleranceS = 300): boolean {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header);
  if (!m || Math.abs(nowS - Number(m[1])) > toleranceS) return false;
  const expected = createHmac('sha256', secret).update(`${m[1]}.${body}`).digest();
  return timingSafeEqual(expected, Buffer.from(m[2]!, 'hex'));
}
// lib/webhooks/schedule.ts
export const RETRY_SCHEDULE_S = [60, 120, 240, 480, 960, 1920] as const;
export const MAX_ATTEMPTS = RETRY_SCHEDULE_S.length + 1; // 7
export const nextDelayS = (attemptJustFailed: number): number | null => RETRY_SCHEDULE_S[attemptJustFailed - 1] ?? null;
```

### Bearer mode and cursor
```ts
// lib/api/v1/cursor.ts
export type Cursor = { t: string; id: string };
export const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString('base64url');
export function decodeCursor(s: string): Cursor | null {
  try {
    const o = JSON.parse(Buffer.from(s, 'base64url').toString('utf8')) as Partial<Cursor>;
    return typeof o.t === 'string' && !Number.isNaN(Date.parse(o.t)) && typeof o.id === 'string' ? { t: o.t, id: o.id } : null;
  } catch { return null; }
}
// route handler (sketch): invalid cursor -> ApiError(400, 'VALIDATION_ERROR', 'Invalid cursor')
```

### OpenAPI spec registration (shape verified with zod 4.6.7 + 9.1.0)
```ts
import { z } from 'zod';
import { OpenAPIRegistry, OpenApiGeneratorV31, extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
extendZodWithOpenApi(z);
export const registry = new OpenAPIRegistry();
registry.registerComponent('securitySchemes', 'bearerAuth', { type: 'http', scheme: 'bearer' });
export const ErrorBody = registry.register('Error', z.object({ error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }) }));
registry.registerPath({ method: 'post', path: '/route-check', security: [{ bearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: RouteCheckInput } } } },
  responses: { 200: { description: 'Verdict (advisory)', content: { 'application/json': { schema: RouteCheckResultSchema } } },
               400: { description: 'Validation error', content: { 'application/json': { schema: ErrorBody } } } } });
registry.registerWebhook({ method: 'post', path: 'cmr.approved', request: { body: { content: { 'application/json': { schema: CmrApprovedEvent } } } }, responses: { 200: { description: 'Acknowledge with any 2xx' } } });
export const buildDocument = () => new OpenApiGeneratorV31(registry.definitions)
  .generateDocument({ openapi: '3.1.0', info: { title: 'CMR Flow API', version: '1.0.0' }, servers: [{ url: '/api/v1' }] });
```

### Auto refresh island
```tsx
'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
export function AutoRefresh({ intervalMs = 30_000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') router.refresh(); };
    const id = setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [router, intervalMs]);
  return null;
}
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `geometry_simplify` on ORS requests | simplify locally; ORS rejects it together with `extra_info` | ORS forum report, current versions | do not send it |
| Next `middleware.ts` | `proxy.ts`, not used here | Next 16 | Bearer auth lives in the route wrapper |
| `unstable_after` | `after` from `next/server` | stable since Next 15.1 | use for post-commit route check after hand link |
| pg-boss jittered `retryBackoff` | app-controlled schedule via `startAfter` per attempt | SPEC 13 decision | queue `retryLimit: 0` |
| ORS `waycategory` storage | encoded values (v9.4.0), ferry bit still documented | ORS 9.4.0 changelog | assert the ferry bit in the record script for Rotterdam-Leeds so a regression is loud |

**Deprecated/outdated:** `@turf/along` for dense routes (O(n) per call); `@serwist/next` irrelevant here.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | ORS geocode returns Pelias fields `confidence`, `match_type`, `layer`, `country_a` | Pattern 2/3 | Acceptance rule must be adapted; record two live responses first |
| A2 | `radiuses: [-1,-1]` is accepted by the public API and lifts the 350 m snap limit (forum evidence mixed) | Pattern 2 | Some seeded orders fail with 2010; use a larger finite radius or snap to the geocoded city centre |
| A3 | Geocode endpoint accepts the key in the `Authorization` header (docs show `api_key` for GET) | Pattern 2 | Fall back to `api_key` query param and redact it in logs |
| A4 | Standard quotas 2,000 directions/day, 40/min, 1,000 geocodes/day, 100/min | Pattern 2 | Limiter constants change |
| A5 | Simplified real route fixtures are about 2-4 points/km (tens of KB each) | Pattern 1 | Repo bloat; adjust tolerance, budget test fails loudly |
| A6 | Scalar React bundle needs no `unsafe-eval`; no other external request with the listed config | Pattern 9 | CSP in Phase 4 needs a relaxation; test in a browser |
| A7 | Playwright 1.64 `page.clock` can drive the 30 s refresh test | Pattern 10 | Use a shorter interval prop in e2e |
| A8 | ORS 429 includes `x-ratelimit-*` headers; body shape unknown | Pattern 2 | Only status code is used, so low impact |
| A9 | `waycategory` index ranges refer to geometry coordinate indices | Pattern 2 | `ferryKm` wrong; the boolean ferry flag is unaffected |
| A10 | Unsalted sha256 is adequate for 256-bit random API keys | Pattern 9 | None for random keys; would be wrong for user-chosen passwords |
| A11 | Slopcheck-unverified packages are legitimate (five well-known packages named in SPEC/STACK) | Package audit | Planner gates `pnpm add` behind one human-verify checkpoint |
| A12 | Webhook consumers dedupe on `body.id` and tolerate unordered delivery | Pattern 7 | Document clearly in OpenAPI webhooks description |
| A13 | `cmr.flagged` semantics (new warn/block code after initial extraction) | Pattern 6 | Mismatch with DSV expectation; confirm in discuss |

## Open Questions (RESOLVED)

1. **"Saving creates a new version" for the route override (D-08).** RESOLVED: D-19 (audit event only).
   - What we know: `CmrVersion.data` is the SPEC §8 `CmrFields` shape that is hashed, diffed, validated and compared by `decideInTx` (`valuesChanged`), and an approved record reopens when values change (SPEC 24.9).
   - What's unclear: whether the user means a literal `CmrVersion` or just an audited state change.
   - Recommendation: write a hash-chained `route_override` event plus the `routeCheck` projection (event-only plan, allowed by `mutate()`), no `CmrVersion`. A literal version would force a schema change to `CmrFields` and would reopen approved records for an advisory note. Confirm with the user; if a version is required, put the override under `data.meta` and exclude it from `valuesChanged`.

2. **Who may use the capture QR page.** RESOLVED: D-20. SPEC FR-O-01 lists capture QR codes under admin; ROADMAP criterion 3 says "a clerk can open a printable A4 sheet". Recommendation: clerk can view and print, admin creates and revokes.

3. **`POST /cmrs` and `GET /cmrs/{id}/pdf` in Phase 2.** RESOLVED: D-22. They need Module A (Phase 3). Recommendation: documented `501 NOT_IMPLEMENTED` in the standard error shape, marked `x-status: planned` in OpenAPI, covered by a test so the shape is stable. REQUIREMENTS FR-API-02 text lists "pdf" but not `POST /cmrs`.

4. **ORS key timing.** RESOLVED: D-21 (human checkpoint, no synthetic mode; the --synthetic recommendation below is superseded). The record script and live path need `ORS_API_KEY`. Recommendation: one `checkpoint:human-action` for the key and `pnpm routes:record`, with the `--synthetic` mode so nothing else blocks. After recording, commit fixtures and re-run the 10-order test.

5. **`cmr.flagged` definition and event ordering.** RESOLVED: D-22. Not defined in SPEC; recommended semantics in Pattern 6. Add a SPEC 24.11 note.

6. **`GET /cmrs` ordering.** RESOLVED: D-22. SPEC lists `since` and `cursor` without an ordering. Recommendation: `(updatedAt asc, id asc)` changes feed (Pattern 9). Confirm that DSV-style pollers want ascending change order rather than newest-first.

7. **Demo webhook receiver.** RESOLVED: no decision needed (use a public https request catcher). localhost is blocked in production; the demo needs a public https request catcher. No decision needed unless the user wants a built-in "echo" endpoint (it would be an allowed internal target, so it contradicts the guard).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node.js | everything | yes | 24.22.2 | — |
| pnpm | install | yes | 12.16.1 | — |
| PostgreSQL (local) | integration tests, e2e, migration | no (ECONNREFUSED; Docker daemon not running) | — | `pnpm db:up` after starting Docker Desktop; SQL for KPI could not be executed here |
| Docker Desktop | `pnpm db:up` | not running | — | start Docker Desktop (WSL2) |
| ORS API key | live route, record script | no | — | `--synthetic` fixtures and `countries_only` |
| Outbound internet | ORS | yes (401 returned for a keyless call) | — | — |
| slopcheck | package audit | no (install denied) | — | human-verify checkpoint |
| Public webhook receiver | demo only | not provisioned | — | any public https request catcher |

**Missing dependencies with no fallback:** none blocking research; execution needs Docker/Postgres for integration and e2e.
**Missing dependencies with fallback:** ORS key (synthetic fixtures), slopcheck (checkpoint).

## Validation Architecture

> `workflow.nyquist_validation` is `false` in `.planning/config.json`; this section is included because the orchestrator asked for it explicitly.

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest 5.0.5 (projects `unit`, `integration`), Playwright 1.64.1 (Pixel 7) |
| Config file | `vitest.config.ts`, `playwright.config.ts` |
| Quick run command | `pnpm test:unit` |
| Full suite command | `pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e` |

### Phase Requirements to Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| FR-R-08 | All 10 seeded verdicts and flags with fixed country lists; RS 2026-10-30 R2 vs 2026-11-16 clean; HR to AT R1; transit BA R4; unknown code fails closed; F3 stale; F4 date | unit | `vitest run --project unit tests/unit/route/rules.test.ts` | no, Wave 0 |
| FR-R-03 | sampler distance/spacing, per-part index, Duisburg-Lille contains BE >= 2 km, coastal null absorbed, bridge not ferry, start/end from declared | unit | `vitest run --project unit tests/unit/route/borders.test.ts` | no |
| FR-R-02 | provider chain order, ORS failure to fixture to countries_only, limiter denial, fixture schema and size budget, record script assertions (BE transit, ferry flag) | unit | `vitest run --project unit tests/unit/route/providers.test.ts` | no |
| FR-R-01 | geocode acceptance rule, null result cached, provider error not cached (in-memory store) | unit | `vitest run --project unit tests/unit/route/geocode.test.ts` | no |
| FR-R-04 | override writes `route_override` event, recomputes verdict, survives Re-run, reset clears, unknown country 422 | integration | `vitest run --project integration tests/integration/route-check.test.ts` | no |
| FR-R-06 | tab shows advisory text and data date; forbidden-phrase test stays green | unit + e2e | `vitest run --project unit tests/unit/legal-labels.test.ts` | exists (extend) |
| FR-R-07 | `POST /api/v1/route-check` equals the engine result, no DB write, 401 without key | integration | `vitest run --project integration tests/integration/api-route-check.test.ts` | no |
| FR-O-05 | sheet renders one QR with `M` correction and four language blocks; revoked link refused by capture route | unit + integration | `vitest run tests/unit/office/capture-sheet.test.ts` | no |
| FR-O-06 | `berlinDayStart` DST cases, median, by-flag counts via real SQL, chips link to flag filter | unit + integration | `vitest run tests/unit/office/kpi.test.ts` | no |
| FR-API-01 | bearer auth, revoked key, wrong scheme, cookie not accepted, rate limit 429 + Retry-After, error shape | integration | `vitest run --project integration tests/integration/api-auth.test.ts` | no |
| FR-API-02 | each endpoint happy path and 404/409/422; cursor paging stable under inserts; no personal data in serialized output; file scoped to cmr; 501 for planned | integration | `vitest run --project integration tests/integration/api-v1.test.ts` | no |
| FR-API-03 | HMAC format, fresh `t` per attempt, schedule, CAS claim, attempt rows, stale job skipped, SSRF cases, local receiver delivery incl. failing receiver | unit + integration | `vitest run tests/unit/webhooks tests/integration/webhook-dispatch.test.ts` | no |
| FR-API-04 | document validates as OpenAPI 3.1, every route registered, webhooks listed, `/api-docs` renders | unit + e2e smoke | `vitest run --project unit tests/unit/api/openapi.test.ts` | no |
| FR-X-02 | podStatus transitions (capture, approve DELIVERY_POD, reject, reopen, PICKUP approve unchanged), payload keys, concurrent two-CMR order | integration | `vitest run --project integration tests/integration/pod-status.test.ts` | no |

### Sampling Rate
- **Per task commit:** `pnpm test:unit` (all new engines are pure, seconds)
- **Per wave merge:** `pnpm test` (adds integration against `cmr_test`)
- **Phase gate:** full suite plus the two new Playwright specs (route tab and KPI refresh, admin page) green before `/gsd:verify-work`

### Wave 0 Gaps
- [ ] `tests/unit/route/*.test.ts`, `tests/unit/webhooks/*.test.ts`, `tests/unit/office/*.test.ts`, `tests/unit/api/openapi.test.ts`
- [ ] `tests/integration/{route-check,api-route-check,api-auth,api-v1,webhook-dispatch,pod-status}.test.ts`
- [ ] `tests/e2e/route-tab.spec.ts`, `tests/e2e/admin-integrations.spec.ts` (no ORS key, no webhook delivery in e2e)
- [ ] `fixtures/routes/` (real or synthetic) and the three Duisburg-Lille, Rotterdam-Leeds, Hungary-Serbia cases
- [ ] Update `tests/unit/kernel-guard.test.ts` allow-lists and `tests/integration/mutate-outbox.test.ts` assertions
- [ ] Framework install: none (Vitest and Playwright present); Docker must be running for integration and e2e

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes | Bearer API keys: 256-bit random, stored as sha256, revocable; office session unchanged; no cookie auth on `/api/v1` |
| V3 Session Management | yes (existing) | HS256 cookie unchanged; admin pages re-check role server-side |
| V4 Access Control | yes | `office:admin` for keys/webhooks/revoke; per-record file scoping; API cannot bypass block flags |
| V5 Input Validation | yes | zod on every `/api/v1` and admin route; cursor decoded defensively; override codes validated against known countries; webhook URL parsed by `URL` and classified |
| V6 Cryptography | yes | `node:crypto` HMAC-SHA256, `timingSafeEqual`, `randomBytes`; never hand-rolled |
| V8 Data Protection | yes | allow-list serializers, no driver contact/name in API or webhooks, ORS key only in env and header |
| V10 Malicious Code / V13 API | yes | SSRF guard (blocklist, socket-bound lookup, IP-literal check, no redirects, timeouts, response size cap), rate limits, consistent error shape without stack traces |

### Known Threat Patterns for this stack

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| SSRF via webhook URL (private IP, metadata, DNS rebinding, IP literal, redirect) | Tampering / Info disclosure | Pattern 8; checked at registration and at send; `https` only in production |
| Stolen or guessed API key | Spoofing | 256-bit keys, hash only, revoke, per-key limiter, `lastUsedAt` visible to admin |
| Webhook forgery / replay | Spoofing | HMAC with per-subscription secret, timestamp in signed payload, receiver verification example with tolerance |
| IDOR on files and records | Info disclosure | scope file to cmr id; serializers allow-list |
| API approve abuse | Elevation of privilege | same kernel rules, block flags enforced, audited with key name as actor |
| Secret leakage in logs | Info disclosure | key in headers only; pino redact `authorization`; do not log webhook secrets or request bodies |
| Rate-limit evasion via spoofed `x-forwarded-for` | Spoofing | existing `clientIp` takes the Nth entry from the right; no shared "unknown" bucket |
| XSS through QR SVG injection | Tampering | SVG generated from our own token URL; label rendered as text, never inside the SVG string |
| Quota exhaustion of ORS | Denial of service | cache, 30/min limiter, fallback chain |

## Sources

### Primary (HIGH confidence)
- Repository inspection: `lib/api/define-route.ts`, `errors.ts`, `rate-limit.ts`, `client-ip.ts`; `lib/cmr/service.ts`, `review.ts`, `decide.ts`, `kernel-types.ts`; `lib/jobs/*`; `lib/office/inbox-query.ts`; `prisma/schema.prisma`, `prisma/seed.ts`; `data/*.json`; `tests/unit/kernel-guard.test.ts`; `tests/integration/mutate-outbox.test.ts`; `i18n/request.ts`; `render.yaml`, `playwright.config.ts`.
- pg-boss 12.38.0 shipped types and `plans.js` (queue options, `updateQueue`, `startAfter`, `retryLimit`, `Job.retryCount`).
- Local experiments (Node 24.22): sampler plus per-part index on the real Natural Earth file; `@turf/simplify`; zod-to-openapi 9.1.0 with zod 4.6.7 including `registerWebhook`; Scalar 0.9.88 config types; `node:net` BlockList and `https.request({lookup})` including the IP-literal bypass; `createTranslator`; `qrcode` version/size; Berlin day start across DST.
- Next.js docs: `useRouter.refresh()` (https://nextjs.org/docs/app/api-reference/functions/use-router), `after` (https://nextjs.org/docs/app/api-reference/functions/after), CSP guide (https://nextjs.org/docs/app/guides/content-security-policy).
- ORS docs: waycategory (https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/extra-info/waycategory), extra info (https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/extra-info), requests and return types, routing options, error codes (https://giscience.github.io/openrouteservice/api-reference/error-codes), structured geocoding query (https://giscience.github.io/openrouteservice/v7.1.1/documentation/Structured-Geocoding-Query).
- Scalar docs: https://scalar.com/products/api-references/integrations/react and https://scalar.com/products/api-references/configuration.
- next-intl: https://next-intl.dev/docs/environments/actions-metadata-route-handlers.
- npm registry (`npm view`, downloads API), live ORS call without a key (401 body).

### Secondary (MEDIUM confidence)
- ORS FAQ and forum threads (429, `x-ratelimit-*`, `radiuses`, `geometry_simplify` plus `extra_info`), ORS CHANGELOG (9.4.0 encoded values for waycategory).
- Third-party listing of ORS free plan limits; STACK.md for quotas and the 6,000 km limit.

### Tertiary (LOW confidence)
- Pelias response field names from training knowledge (A1); Playwright `page.clock` (A7).

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH for versions and APIs (executed locally); MEDIUM on package legitimacy (slopcheck unavailable)
- Architecture: HIGH for kernel, queue and API integration (read from the actual code); MEDIUM for ORS live behaviour
- Pitfalls: HIGH where reproduced (IP-literal bypass, sea gaps, guard test, queue defaults), MEDIUM for ORS-specific ones

**Research date:** 2026-11-10
**Valid until:** 2026-11-24 (demo window; ORS and Scalar versions move quickly, re-check Scalar config keys if the version changes)

## Suggested plan slicing (for the planner)

1. **Wave 0:** `checkpoint:human-verify` for packages; `pnpm add`; one Prisma migration (`ApiKey.prefix/lastUsedAt`, `WebhookSubscription.createdAt`, `WebhookDelivery.failedAt/lastError/lastAttemptAt` + index, `WebhookAttempt`, `GeoCache`, `RouteCache`, `CaptureLink.revokedAt`, `CmrRecord.routeVerdict` + `@@index([updatedAt, id])`); env schema, `.env.example`, `render.yaml`; empty test files; SPEC 24.11 note (borders-API question, decisions above).
2. **Pure cores with tests:** `evaluateRoute`, sampler and border index, SSRF classifier, HMAC and schedule, cursor, `berlinDayStart`/median, `derivePodStatus`/`podComplete`.
3. **Kernel changes:** projection fields, route check write, enrichment and podStatus, `cmr.captured`/`cmr.extracted`/`cmr.flagged`, api actor exception, guard updates, outbox test update.
4. **Route pipeline:** ORS client, cache, fixture provider, record script (synthetic mode), orchestrator, triggers (extract handler, `after()`, Re-run, override endpoints).
5. **Dispatcher and API v1:** queue handler, sweep extension, `defineRoute` api mode, endpoints, OpenAPI, Scalar page.
6. **Office UI:** KPI strip with refresh, inbox verdict chip, Route check tab with chips, admin integrations page, capture links page and print sheet, sidebar links by role; i18n files (en, de complete; nl, pl for `captureSheet` and route reason texts).
7. **Docs and e2e:** `docs/PROGRESS.md`, API docs (signature verification example), Playwright specs, demo-reset update (keep API keys and capture links; clear deliveries/attempts; reset `podStatus`), checkpoint for the ORS key and `pnpm routes:record`.
