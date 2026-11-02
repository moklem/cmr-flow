# Feature Landscape

**Domain:** eCMR creation, paper-CMR capture and proof-of-delivery (POD) for a freight forwarder with subcontracted hauliers (DSV)
**Researched:** 2026-11-02
**Mode:** Ecosystem, scoped as delta findings against `docs/SPEC.md` v1.0 (SPEC is not rewritten here)
**Overall confidence:** MEDIUM. Competitor facts come from vendor pages and fact sheets (marketing, not independent). Domain and pain-point facts come from the project's own briefing PDFs, which cite the CMR Convention and IRU.

---

## How to read this file

- "SPEC" column: `Covered` (FR id given), `Partial`, or `MISSING`.
- Complexity is for a 2-week student prototype, assuming the fixed stack from CLAUDE.md.
- Market evidence is tagged `[TF]` TransFollow, `[TP]` Transporeon/Trimble, `[PI]` Pionira, `[SH]` Shippeo, `[DD]` Dashdoc, `[IC]` instantCMR, `[FE]` Fieldeas, `[BR]` project briefing PDFs, `[IDP]` generic document-AI vendors.

---

## Table Stakes

Features the user groups expect. Missing means the product feels incomplete or the demo story breaks.

### A. Digital CMR (Module A) and shared across eCMR products

| Feature | Why expected | Complexity | SPEC | Notes |
|---|---|---|---|---|
| Pre-fill from the transport order, driver only checks and completes | Core eCMR value; re-typing is pain point 1 `[BR]`. All vendors integrate with TMS/ERP `[TF][TP][PI]` | Low | Covered FR-A-01 | Mock orders are fine. |
| Signing on glass (finger signature) by sender, carrier, consignee | Universal `[TF][TP]` | Low | Covered FR-A-03, A-06 | signature_pad. |
| Sign by link or QR, signer can use own phone or the driver's | Standard in all vendors `[TP][SH][PI]` | Low-Med | Covered FR-A-06 (`SIGN_CONSIGNEE`) | Also needed for sender (box 22) on own phone: `SIGN_SENDER` scope exists in the model, make sure a UI flow uses it. |
| Reservations/findings at loading and delivery, with photos | `[TP]` item-level findings with pictures; `[BR]` box 8 decides who pays for damage | Med | Covered FR-A-03 step 4, A-06 | Standard phrases + photos is the right shape. |
| Timestamps for arrival/departure (box 3, box 24) | `[BR]` evidence for waiting time; `[TF]` records timestamps | Low | Covered ("Now" buttons) | |
| Evidence captured with each signature (time, device, optional geo) | `[TF]` photos, timestamps, geolocation, certificate | Low | Covered (`Actor`) | Honest label: "who said they were whom", not verified identity. |
| Share final copy: QR, email, SMS/link, print | `[TP]` QR default, email, SMS; print once shipper signed | Low-Med | Covered FR-A-05 | SMS via `sms:` link is acceptable. |
| Final signed document emailed to consignee/sender after delivery | `[TP]` consignee receives final eCMR by email if address is known | Low | **MISSING** (email only at issue) | Add: on `delivered`, regenerate PDF (box 24 embedded) and offer email to consignee/sender. Reuse FR-A-05 mailer. |
| Audit trail of every action, versions kept | `[TF]` every action logged; `[TP]` all versions stored | Med | Covered FR-T-01..06 | Stronger than most (hash chain). |
| Document available at roadside check | `[FE]` QR verifiable by inspectors; `[BR]` driver must show note at controls | Low-Med | Partial (`/v/` page, QR in PDF, FR-A-07 offline is only "should") | Raise a minimal version to **must**: after issue, PDF is stored in the device (IndexedDB/Cache) so the driver can show it without signal. Full offline stepper stays "should". |
| Paper fallback path | `[PI]` hybrid paper/digital; `[BR]` paper still required on some routes | Med | Partial (print flow in FR-A-04, but no way to bring the signed paper back) | See SPEC gap G1: signed print must be re-scannable via Module B and linked to the same record. |
| Cancel / void a CMR | Any issued doc can be created in error (trip cancelled, wrong order) | Low | **MISSING** (stages DRAFT/ISSUED/DELIVERED/CLOSED only) | Add stage `VOID` + audit event `voided` + reason. Never delete. |
| Offline-tolerant driver flow | `[TF]` offline signing; `[DD]` offline with auto-sync | High for full stepper | Partial (Module B queue = must, Module A = should) | Keep Module A offline as "should". Table stakes for the product category, but the demo does not need it. |
| Multi-language driver UI | `[PI]` 21 languages; `[TP]` works regardless of spoken language | Low-Med | Covered NFR-05 (EN/DE/NL/PL) | Subcontracted drivers also speak RO/BG/LT/UA/TR. Use icon-led UI, and keep RO keys present (already specified). |

### B. Paper-CMR capture / POD capture (Module B)

| Feature | Why expected | Complexity | SPEC | Notes |
|---|---|---|---|---|
| Photograph document with phone, multi-page, auto-upload | Core of POD apps `[IC][DD]` | Low | Covered FR-B-04, B-05, B-09 | |
| Auto crop/deskew/contrast | `[IC]` automatic crop and correction | Med | Partial (resize + EXIF only; perspective crop = "could") | Server-side is not allowed to alter the original (integrity), so enhance only the derivative sent to the model. Keep "could". |
| Blur/dark/size check before upload | `[IDP]` quality gate; sunlight/glove conditions `[BR]` | Med | Covered FR-B-06 | Good. Tune thresholds on real phone photos early. |
| Offline capture queue with auto-retry | `[DD][TF]` | Med-High | Covered FR-B-08 | iOS has no Background Sync: "retry on app open" is the honest guarantee. Say so in UI. |
| Receipt for the driver as proof of submission | Driver's money depends on POD `[BR]` pain 7 | Low | Covered FR-B-18 | This is a real selling point for subcontractors. |
| Extraction with per-field confidence, validation, human check of exceptions only | `[IDP]` confidence routing, exception-only review, matching to reference doc | High | Covered FR-B-10..20 | Industry pattern is exactly the SPEC design. |
| Match document to order/shipment | `[IDP]` validate against reference record | Med | Covered FR-B-14 | |
| Document-type guard: "is this a CMR at all?" | IDP products classify before extracting `[IDP]`. Drivers will photograph delivery notes, pallet slips, blank pages | Low | **MISSING** | Add `documentType` + `isCmr` to the tool schema; flag `NOT_A_CMR` (block) and let the confirm screen say "This does not look like a CMR". Same model call, near-zero cost. |
| Duplicate detection | Same CMR scanned twice (driver retries, dock + driver) | Low-Med | **MISSING** | Dedup on file sha256 (hard) and on `dsvOrderRef + captureMoment` (soft flag `POSSIBLE_DUPLICATE`). Needed so KPIs and webhooks do not double count. |
| "POD received" state per order | The business trigger is order-level (invoice + subcontractor payment) `[BR]` pain 7 | Low | **MISSING** (state lives on `CmrRecord`, not `Order`) | Derive `Order.podStatus` = NONE / PENDING_REVIEW / RECEIVED from linked CMRs. Surface on Orders page and in API/webhook. |
| Rejected scans lead to a re-scan | Back-office rejection is useless if the driver never learns | Low | Partial (reject exists; `statusUrl` exists) | The driver status page for the receipt must show "Rejected: reason, please scan again" with a button. No identity needed, the receipt link is the channel. |
| Original image immutable, derived copies versioned | Evidence/claims use `[BR]` | Low | Covered | |
| Searchable records | Back-office staff replace manual archive search | Low-Med | Covered FR-O-02 | Free-text over publicId, order id, consignee, plates. |

### C. Back office

| Feature | Why expected | Complexity | SPEC | Notes |
|---|---|---|---|---|
| Review queue with filters, default "needs review" | `[IDP]` exception queue | Low-Med | Covered FR-O-02 | |
| Side-by-side image and fields, inline edit with versioning | `[IDP]` | Med | Covered FR-O-03 | |
| Approve / reject with reason | | Low | Covered | |
| Auto-approval rule for clean documents | `[IDP]` straight-through processing is the ROI | Low-Med | Covered FR-B-20 | Report "touchless rate" in KPI (FR-O-06). |
| Claims routing for reservations | `[BR]` reservations decide liability | Low | Covered (flags `RESERVATIONS_*`) | |
| CSV export | | Low | Covered FR-O-07 | |
| Audit trail visible per record | `[TF][TP]` | Low | Covered | |
| Revoke a share/capture link | Links are bearer secrets; lost phone, wrong recipient | Low | **MISSING** (field `revokedAt` exists, no action) | One button on the CMR detail and capture-links page. |

### D. DSV IT / API

| Feature | Why expected | Complexity | SPEC | Notes |
|---|---|---|---|---|
| REST API, API keys, OpenAPI docs | `[TF]` Connect API, 50+ integrations; `[PI]` API/EDI/CSV | Med | Covered FR-API-01..04 | |
| Webhooks with signature and retry | Event-driven POD hand-off | Med | Covered FR-API-03 | pg-boss has native retry/backoff, so keep it on pg-boss rather than hand-rolling. |
| Webhook payload carries enough to route without a second call | Invoice trigger needs "POD for order X is complete" | Low | Partial: payload lacks `dsvOrderId`, `origin`, `captureMoment`, `podComplete` | Add those four fields. Without `captureMoment`/`podComplete`, a pickup scan approval looks identical to a POD approval. |
| Delivery log with redeliver/test | Integrators debug with it | Low | Partial (`WebhookDelivery` table, no UI/test event) | Add a minimal admin list and a "send test event" button. |
| Idempotency on `POST /orders` and `POST /cmrs` | TMS retries | Low | Partial (orders upsert; `POST /cmrs` not idempotent) | Return existing open CMR for the order, or accept `Idempotency-Key`. |

---

## Differentiators

Not expected by every user, but they set this product apart. Several already exist in SPEC and are the project's real USP.

| Feature | Value proposition | Complexity | SPEC | Notes |
|---|---|---|---|---|
| Scan any paper CMR and get a checked, order-matched record in under a minute | Market eCMR vendors need both parties onboarded; paper capture works with every haulier from day 1. Only POD scanners (`[IC]`) overlap and they stop at images | High | Core (Module B) | This is the main scenario. |
| Route checker with dated rules ("can this trip run digital?") | Vendors do not tell the user up front; legal ground changes (Serbia 2026-11-02). `[BR]` shows payers and countries decide | Med-High | Core (FR-R-*) | Keep "advisory" wording. |
| Benelux pilot awareness in the route checker | Belgium is not a Protocol party, but an intra-Benelux eCMR pilot with approved suppliers runs to 9 July 2027 `[TF]`. DSV has big Belgian flows | Low | **Note only** | Rule R1 stays correct for BE-DE. For BE/NL/LU-only routes the engine would say PRINT_REQUIRED, which is also correct for us (we are not on the approved-supplier list `[Mobilit.belgium]`). Add one informational reason text, no new verdict logic. |
| Hash-chained audit trail with public verify and tamper demo | Competitors claim "tamper-proof" without a demonstrable check | Med | Core (FR-T-*) | Great demo moment. |
| Subcontractor-friendly: no login, no install, receipt number | Market model is "issuer pays, carrier gets a free app" `[PI]` but still account-based; zero-friction fits the asset-light model | Low | Core | |
| Confidence-gated confirm screen on the phone (driver confirms only amber fields) | Moves correction to the person who holds the paper | Med | Covered FR-B-17 | |
| Mixed paper/digital loop: print a Module A CMR, sign on paper, re-scan, link to the same record by printed `publicId` | `[PI]` sells "hybrid" as a first-class mode | Low-Med | **MISSING** (gap G1) | Strong story for PRINT_REQUIRED routes. Implementation is small: add `publicId` to the extraction prompt and match step 0 (publicId exact). |
| Claim-deadline clock after delivery with reservations | `[BR]` deadlines: 7 days (apparent damage), 21 days (non-apparent / delay), 30/60 days (lost), 1 or 3 years (limitation). Nobody in the researched set shows this | Low | **MISSING** | Pure function `claimDeadlines(deliveryDate)` + a chip in the claims-flagged records. Rules in `data/`, not code. |
| Waiting-time evidence from box 3 / box 24 times | `[BR]` times support waiting-time claims against sender or consignee | Low | **MISSING** | Compute dwell = departure - arrival on both boxes; show on detail page and KPI. |
| Evidence pack download (PDF + hashes + audit JSON) | Claims and customer disputes | Low-Med | Partial (PDF cover page exists for paper-origin) | Could, not must. |
| Item-level goods check at delivery (checkbox per goods line) | `[TP]` | Med-High | **MISSING** | Defer. |
| Bulk signing | `[TF]` signing in ~30 s | Med | **MISSING** | Defer: only matters with multi-drop operations. |
| Seal numbers on the CMR | `[TP]` seal information; "sealed trailer" is a standard reservation | Low | **MISSING** (not in §8 schema) | Add optional `seals: string[]` under `otherIndications`. One field, plus extraction. |
| Messenger channel (WhatsApp/Telegram) for drivers | `[TF]` | High | n/a | Not in scope. |

---

## Anti-Features

Features to deliberately NOT build, with the reasoning for each.

| Anti-feature | Why avoid | What to do instead |
|---|---|---|
| OTP / eIDAS advanced or qualified signatures | `[TP]` uses email/phone auth with eIDAS advanced signatures; replicating it conflicts with principle 1 and cannot be made legally meaningful in a prototype | Typed name + drawn signature + device/time/geo evidence. State the weaker evidence level plainly in docs and on the verify page. Mention OTP as an optional next step. |
| Claiming eCMR legal equivalence or eFTI certification | Principle 5. The Protocol needs agreed procedures; eFTI needs certified platforms | Use "verified digital copy" and "digital CMR (eCMR-ready)". |
| Unauthenticated order search or order list on field pages | Exposes customer/consignee data to anyone with a capture link. SPEC §2 lists "dock staff create outbound CMRs from orders" with no login, which cannot be done safely on the field app | Dock staff use the office UI or API to create CMRs; field users only open scoped links. Optionally print per-order QR sheets from the office. |
| Driver or sender accounts, password reset, profiles | Contradicts "no login"; support burden | Link/QR tokens, name typed once. |
| Real-time tracking / ETA / geofencing / telematics | Transport visibility is a separate market (Shippeo, Transporeon) | Optional geo on signature only. |
| In-app printer discovery / native app | Browsers cannot do it | OS print dialog, PDF download. |
| Successive carrier (box 7) flow and Art. 12 instruction changes | Needs copy-1 semantics and counter-parties; already out of scope | Keep field in schema, no UI. |
| Self-trained OCR models or fine-tuning | Time sink; vision LLM with schema is state of the art for low volume | Forced tool call + validation + confidence caps. |
| Auto-correcting values the model could not read | Violates principle 3 | `null` with low confidence, human fills. |
| Document types beyond CMR (delivery note, pallet exchange slip, T1, weighbridge ticket) as extraction targets | Each type is a new schema; `[PI]` lists many e-document types, but that is a platform play | Allow as extra pages; classify and flag `NOT_A_CMR` when the main page is something else. |
| Notification center (SMS/push/email for every event) | Webhooks and the inbox cover the demo | One email at issue and one at delivery. |
| Weighbridge, yard management, kiosk integrations | `[PI]` roadmap items | Not relevant to the case. |
| Invoicing/payment execution | DSV's ERP does it | Webhook `cmr.approved` with `podComplete` is the hand-off. |
| Mobile pixel-perfect paper grid editing for all 24 boxes | High UI cost, low driver value | Guided stepper edits; grid is a read-only status map (see over-scope list). |

---

## Feature Dependencies

```
Zod CMR schema (§8) ──► extraction tool schema ──► extraction worker ──► validation ──► matching ──► flags ──► auto-approval ──► webhooks
        │                                                                  ▲
        └──► pre-fill (Module A) ──► PDF render ──────────────────────────┘ (PDF also feeds paper-origin cover page)

Audit chain (pure) ──► every state change (capture, confirm, edit, sign, issue, approve) ──► verify page + tamper demo
Versioning ──► office edit, user confirm, post-issue changes
Storage interface + sha256 ──► upload ──► audit payload hashes ──► verifyChain

Order table (seed) ──► matching, pre-fill, route check inputs, Orders page, order podStatus
data/*.json ──► rules engine (pure) ──► route banner (driver), CUSTOMS_BORDER flag (paper)
ORS geocode + route ──► countries crossed (Natural Earth) ──► rules engine ──► overrides ──► map
   (rules engine can ship first with fixed country lists; ORS is a later enhancement, SPEC tests already work offline)

Share-link tokens ──► driver flow, consignee signing, verify page
Signature capture ──► PDF embedding ──► email/print/QR ──► delivered ──► auto-approval (digital box 24 counts)
Offline queue (Module B) ──► independent of Module A offline

NEW (delta):
Extraction prompt reads publicId ──► paper fallback re-scan links to Module A record (gap G1)
documentType in schema ──► NOT_A_CMR flag ──► confirm screen message
sha256 + orderRef+moment ──► POSSIBLE_DUPLICATE flag
Order.podStatus ──► Orders page, webhook payload, KPI "orders with POD"
captureMoment + podComplete in webhook payload ──► DSV invoicing trigger
Delivery date + reservations ──► claim-deadline chip (rules in data/)
```

Critical-path observation: the SPEC milestone order (M1 core, M2 backend, M3 frontend, M4 back office) already puts the vertical slice for Module B first. Module A depends on PDF, share links and signatures, none of which Module B needs, so it is a clean second slice. Route checker depends only on the pure engine for the demo, ORS is the risky part and should not block M6/M7.

---

## SPEC Gaps Summary (delta findings)

| # | Gap | Who notices | Sev. | Fix size |
|---|---|---|---|---|
| G1 | Printed Module A CMR (PRINT_REQUIRED route) cannot be linked back when the signed paper is scanned | Back office, driver | High | Small: read `publicId` in extraction; match step 0 on it; mark the digital record `PAPER_ORIGINAL_REQUIRED` fulfilled when the scan arrives |
| G2 | No order-level POD status; webhook payload cannot tell a POD approval from a pickup approval | DSV IT, billing | High | Small |
| G3 | No `NOT_A_CMR` / document-type guard | Back office | Med | Tiny (schema + flag) |
| G4 | No duplicate detection | Back office, KPIs | Med | Small |
| G5 | No void/cancel for digital CMRs | Dock staff, office | Med | Tiny |
| G6 | Driver status page does not specify rejection + re-scan loop | Driver | Med | Small |
| G7 | Final signed PDF is not emailed after delivery; PDF not stored for roadside use | Consignee, driver | Med | Small |
| G8 | Seal number field absent | Dock staff, claims | Low | Tiny |
| G9 | No link revoke action | Admin | Low | Tiny |
| G10 | Webhook delivery log UI / test event / idempotent `POST /cmrs` | DSV IT | Low | Small |
| G11 | Claim-deadline and waiting-time derivations absent | Claims clerk | Low (differentiator) | Small, pure functions |
| G12 | SPEC §2 says dock staff can "create outbound CMRs from orders" but field app has no auth and no order list | Dock staff | Low (spec inconsistency) | Decide: office-only creation (recommended) |

Consistency notes found while reading (not feature gaps, but the roadmap should resolve them):
- CLAUDE.md "Fixed decisions" still says Anthropic API; SPEC §5/§10 and `.planning/PROJECT.md` say OpenRouter (user decision 2026-11-02). Update CLAUDE.md.
- Party count: `data/ecmr-parties.json` has 42 parties including Serbia (in force 2026-11-02). The carrier briefing (from trade press) calls Serbia the 43rd. Verify against UN Treaty Collection as SPEC §11.4 already says.

---

## Over-Scoped for a 2-Week Prototype

SPEC marks nearly everything "must". These are the items where cost is high relative to demo value. Recommendation is to downgrade, not delete.

| Item (SPEC ref) | Cost | Why over-scoped | Recommendation |
|---|---|---|---|
| Live ORS routing + Natural Earth 1 km sampling + Leaflet map for every check (FR-R-01..05) | High | Needs network at demo time; ferry detection via `waycategory` is fragile; ORS rate limits | Make the pure rules engine plus the 10 seeded verdicts the must. Pre-compute and cache route geometry for the 10 seed orders (3 recorded GeoJSONs are already planned). Leaflet map and ferry detection become "should". Override chips stay (cheap, high demo value). |
| Full 24-box "paper grid" with an editor per box (FR-A-03) | High | 24 editors on mobile for little driver value | Guided stepper is the primary path (it is the driver-friendly one). Grid = read-only status overview with tap-to-jump into the stepper. |
| Module A offline stepper (FR-A-07) | High | Already "should"; keep it there. Only "PDF stored on device after issue" is promoted (see G7) | |
| Module B live viewfinder, perspective crop (FR-B-04 should, FR-B-07 could) | Med | Native camera input is more reliable on iOS | Skip both. |
| Four complete locales EN/DE/NL/PL (NFR-05) | Med | Translating every string, plus reservation phrases, plus QR sheet text | Complete EN + DE (or the demo audience's language); generate NL/PL with a model and spot-check phrases that carry legal meaning (reservation phrases). Keep key parity checks in CI. |
| Settings page, retention job stub (§17, NFR-07) | Low-Med | No demo value | Settings read-only from env: drop the page. Retention: env var only. |
| Eight webhook event types + hand-rolled retry (FR-API-03) | Med | Hand-rolled backoff is easy to get wrong | Use pg-boss retry options for the `webhook` queue. Ship `cmr.approved`, `cmr.needs_review`, `cmr.delivered`, `cmr.issued` first; others are one-line additions. |
| Fraunhofer IML data-model mapping (FR-API-05) | Low | Docs only, no demo value | Keep as "could". |
| Extraction retry at lower resolution (FR-B-12) | Low | Fine, but only after the happy path works | Keep as "should". |
| Trigram matching in Postgres (FR-B-14) | Med | With 10 seeded orders a JS-side scorer does the same | Pure function in TypeScript, unit-tested. No `pg_trgm`. |
| 4 variants x many fixtures including legacy layout and 6 real photos (§19) | Med-High | Needed for the eval claim, but costly | Generate: clean POD, no-box-24, delivery reservation, loading reservation; 2 legacy-layout. The 6 real phone photos are the most valuable part, do them early. |

What is NOT over-scoped despite looking heavy: hash chain and DB triggers (small, drives acceptance #6), OpenAPI from zod (mechanical), verify page, KPI header (four queries), CSV export.

---

## MVP Recommendation

Prioritize (in vertical-slice order):
1. **Module B happy path end to end** (capture, upload, mock extraction, validation, matching, confirm, receipt, inbox, approve). This is the Core Value and acceptance criteria 1 and 2. Include G3, G4 and G6 here because they live in the same code paths.
2. **Audit chain, versions, verify page, tamper script** (criterion 6). Pure functions first, as CLAUDE.md requires.
3. **Rules engine with the 10 seeded verdicts** (criterion 4) using fixed country lists; then banner. ORS and map afterwards.
4. **Module A guided stepper to issue and delivery** (criterion 3), with PDF, QR, email, print, and G1 (publicId re-scan link), G5 (void), G7 (final email, PDF stored on device).
5. **API, webhooks, OpenAPI** with G2 payload fields (criterion 5).
6. **One differentiator beyond SPEC if time allows:** claim-deadline chip and waiting-time evidence (G11). Both are pure functions with tests and read well in a business case.

Defer: Module A offline stepper, live viewfinder, Leaflet map polish, extra locales polish, item-level goods check, bulk signing, evidence pack, OTP signatures.

---

## Sources

Confidence tags reflect source strength. Marketing pages are treated as claims, not facts.

- TransFollow digital transport documents page, fetched 2026-11-02: https://www.transfollow.com/digital-transport-documents-management/ (MEDIUM: vendor; signatures, geo/photo evidence, offline, workflows, ISO 27001, Connect API)
- TransFollow Benelux pilot extension: https://www.transfollow.com/benelux-pilot-on-ecmr-extended-until-july-2027/ (MEDIUM: competitor-authored; pilot extended 2025-07-22 to 2027-07-09, BE/NL/LU cross-border)
- Belgian list of recognized e-CMR software suppliers (Pionira NV, Dashdoc, Collect + Go, Viaservice, Disruptive Logistics Innovations, Logistiek zonder Papier, Cargoledger): https://mobilit.belgium.be/en/node/1336 (HIGH for the list, government page)
- Transporeon eCMR fact sheet (QR-based signing, email/phone authentication, item-level findings with pictures, seal info, version storage 5-10 years, final PDF by email): https://www.transporeon.com/website/Fact%20Sheet/product%20pages/DTD%20FactSheet/Factsheet-Digital-Transport-Documents-eCRM_EN.pdf (MEDIUM: vendor fact sheet)
- Pionira presentation, Italian e-CMR event 2025: https://ecmritaly.unioncamere.it/uploads/eventi/presentazione pionira 2025_def.pdf (MEDIUM: vendor deck; issuer-pays model, SMS/QR/portal signing, hybrid paper/digital, 21 languages, 10-year photo archive, TMS/ERP/telematics integrations). The Pionira website itself was not found via search.
- Shippeo eCMR page: https://shippeo.com/platform/products/ecmr (MEDIUM: vendor; async signing via secure link, eFTI alignment claim)
- Fieldeas eCMR QR codes: https://www.fieldeas.com/en/?p=6962 (LOW: one-country claim, mechanism not explained)
- Dashdoc driver app: https://www.dashdoc.com/en/tms/mobile-application-drivers (MEDIUM: vendor; signature, photos, offline, TMS sync)
- instantCMR listings (Capterra, GetApp, app store): https://www.capterra.com/p/10026737/instantCMR/ (LOW: aggregator; CMR scan with auto crop, damage documentation)
- IDP vendor material on confidence routing and exception-only review: https://www.veryfi.com/ocr-api-platform/freight-customs-documents-automation/ and https://www.llamaindex.ai/services/bill-of-lading-ocr (LOW: marketing; accuracy figures not independently verified, none CMR-specific)
- Project files: `docs/SPEC.md`, `.planning/PROJECT.md`, `CLAUDE.md`, `Extra Info/CMR_carrier_pain_points_briefing.pdf`, `Extra Info/CMR-process-explainer-NotebookLM.pdf` (HIGH for domain facts and deadlines, which cite the CMR Convention articles and IRU FAQ; "[Synthesis]" statements in the briefing are the authors' readings)

## Gaps

- Could not confirm whether Transporeon or Trimble capture delivery photos or exception codes beyond the fact sheet; TransFollow API endpoint details and pricing were not found.
- No independent evidence on real-world extraction accuracy for CMRs; the SPEC targets (90 % typed, 75 % handwritten) are untested assumptions until `pnpm eval:extract` runs on real phone photos.
- Whether DSV's own subcontractor terms accept a scanned POD in place of the original was not researched (the briefing notes some payers still demand the signed original). This is a business-case question, not a build question, but it bounds the value of auto-approval.
