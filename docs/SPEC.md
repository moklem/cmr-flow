# Build Spec: CMR Digitalization App (prototype)

Version 1.0 · 2026-10-30 · Owner: project team "Efficient Documentation Handling" (TIDE course, University of Antwerp) · Case company: DSV

This document is the single source of truth for the prototype. Requirement IDs (`FR-…`, `NFR-…`) are stable: reference them in commits, tests and PRs. **Must** = required for the demo. **Should** = build if time allows. **Could** = nice to have.

---

## 1. Goal and success criteria

**Problem.** Paper CMRs travel in truck cabs and end in DSV's back office, where staff scan, classify, type and archive them by hand. The most valuable document is the **signed CMR after delivery**, the proof of delivery (POD). It is needed to invoice the customer, pay the subcontracted haulier and defend claims.

**Goal.** Every CMR becomes a checked digital record, with the image, structured data, flags, order match and audit trail, **within a minute of DSV first touching it**, with no manual typing in the back office.

**Demo success criteria (acceptance):**
1. A driver photographs a signed paper CMR on a mid-range phone. Within **60 s** the back office shows the record with the correct DSV order match, the key fields and the correct flags.
2. Every read POD is checked against its DSV order. A POD that matches its order with a confidence of at least 80 % and carries no hard-stop flag is approved automatically by the system; every other POD lands in the review queue and a clerk approves it (SPEC §24.15, which replaces the always-human rule of §24.4). A POD with reservations, a data mismatch or a missing box-24 signature carries the right flag and always goes to a clerk (a missing signature blocks approval).
3. A Module A CMR is created from a seeded order. It is completed and signed on the phone at pickup, shared via QR code and email, printed via the OS print dialog, and signed by the consignee at delivery. The POD then appears in the back office **without any scan**.
4. The route checker shows the correct verdict and reasons for all 10 seeded orders (§19), including the date-dependent Serbia case.
5. An external client can list, fetch and approve CMRs through the REST API and receives signed webhooks.
6. `/verify` detects a manually tampered audit entry.

---

## 2. Users and constraints

| Persona | Device and context | Needs | Auth |
|---|---|---|---|
| Subcontracted driver (main user) | Own Android or iPhone, often older; in the cab or at the dock; gloves, sunlight, weak signal; may not speak EN/DE | Scan the POD fast, confirm a few fields, get a receipt (proof for payment). Module A: fill the remaining boxes, collect signatures | None (link or QR) |
| DSV dock or warehouse staff | Company or own phone | Scan inbound CMRs. Outbound CMRs are created from orders in the office UI or API; dock staff only open the resulting scoped link (no open order list on field pages) | None for the field app |
| Sender or consignee staff | Use the driver's phone, or their own phone via a link | Sign box 22 / box 24, add reservations | None (scoped share link) |
| DSV back-office clerk (billing, admin, claims) | Desktop browser | Review queue, correct, approve, export, see the audit trail | Login (env-defined users, prototype) |
| DSV IT / systems | Server-to-server | Push orders, pull records, receive events | API key |

Constraints: no install, no account for field users; EU hosting; no real personal data in fixtures.

---

## 3. Glossary

- **CMR**: consignment note under the CMR Convention (international road carriage). Three originals plus an optional fourth.
- **e-CMR Protocol**: the 2008 Additional Protocol that makes an electronic CMR equivalent to paper when its requirements are met (reliable e-signature, agreed procedures).
- **POD**: proof of delivery. In this app, a CMR with box 24 signed and/or stamped by the consignee.
- **Paper-origin record**: a record created by scanning a paper CMR (Module B). The output is a *verified digital copy*.
- **Digital-origin record**: a record created in Module A. The output is a *digital CMR (eCMR-ready)*.
- **Capture moment**: when a paper CMR is scanned: `first_contact` | `terminal_inbound` | `delivery_pod` | `other`.
- **Verdict**: the route checker result: `DIGITAL_OK` < `PRINT_RECOMMENDED` < `PRINT_REQUIRED`.

---

## 4. Scope

**In (must):**
- Module A (full flow)
- Module B (full flow including offline queue)
- Full route checker (geocoding, truck route, countries crossed, all rules)
- Back-office review (a clerk decides every record the system does not approve automatically at a match of at least 80 %, §24.15)
- REST API, webhooks and OpenAPI documentation
- Hash-chained audit trail with verification
- PDF, QR, email and print
- i18n: EN, DE, NL, PL
- Seeded mock DSV orders
- Deployment to Render

**Out (later):**
- Integration with DSV's real TMS
- Qualified or advanced e-signatures
- eFTI platform connection or certification
- Native app (printer discovery)
- DSV single sign-on
- Successive-carrier hand-over flow (box 7). The field exists, but there is no dedicated UI.
- Instruction changes under Art. 12

---

## 5. Architecture

```
[Phone browser: PWA]
  Module A screens ─┐
  Module B capture ─┼─> Next.js API routes ──> PostgreSQL (data, files, jobs via pg-boss)
  Verify page ──────┘          │
                               ├─> Extraction worker ──> OpenRouter API (Claude vision)
                               ├─> Route service ──> OpenRouteService (geocode, route) + Natural Earth polygons (bundled)
                               ├─> PDF / QR / email (SMTP or Resend)
                               └─> Webhook dispatcher ──> DSV endpoints
[Desktop browser] Back-office screens (login)
[DSV systems] REST API (API key) + webhooks (HMAC)
```

- One Next.js app (App Router). Route groups:
  - `(field)` for the public mobile UI
  - `(office)` for the authenticated back office
  - `api/v1` for the external API
  - `api/internal` for the app's own client calls
- Workers: pg-boss in the same Node process for the prototype (`instrumentation.ts` starts the worker). Queues: `extract`, `route-check`, `webhook`, `pdf`.
- Storage: a `Storage` interface (`put`, `get`, `delete`) with a `PostgresBlobStorage` implementation (table `Blob`).

---

## 6. Repository layout

```
/app/(field)/s/[token]/...        Module B scan flow (token = capture link, optional order hint)
/app/(field)/c/[token]/...        Module A driver flow (pickup, delivery)
/app/(field)/v/[token]/page.tsx   public read-only verify view
/app/(office)/...                 back office (inbox, detail, orders, settings)
/app/api/v1/...                   external API
/app/api/internal/...             internal endpoints (upload, confirm, sign)
/lib/cmr/schema.ts                zod schema of CMR fields (§8)
/lib/extraction/                  prompt, tool schema, client, post-processing
/lib/validation/                  field rules, order matching
/lib/route/                       geocode, route, countries-crossed, rules engine (pure)
/lib/audit/                       canonical JSON, hashing, chain append/verify (pure)
/lib/pdf/                         CMR PDF renderer
/lib/storage/                     Storage interface + Postgres impl
/lib/webhooks/                    dispatcher, HMAC signing
/data/ecmr-parties.json           provided (§11.4)
/data/eu-members.json             create (§11.4)
/data/route-rules-meta.json       version, checkedOn, sources
/data/borders/ne_50m_admin_0_countries.geojson   Natural Earth (public domain)
/prisma/schema.prisma, /prisma/seed.ts
/fixtures/cmr-images/*.jpg + *.expected.json
/scripts/eval-extraction.ts, /scripts/make-fixture-cmrs.ts
/docs/SPEC.md, /docs/PROGRESS.md, /docs/openapi.yaml (generated)
```

---

## 7. Data model (Prisma, abbreviated)

```prisma
model Order {            // mock of a DSV TMS order
  id                    String   @id @default(cuid())
  dsvOrderId            String   @unique      // e.g. "DSV-RD-2026-100001"
  customerRef           String?
  sender                Json     // Party
  consignee             Json     // Party
  carrier               Json     // Party (subcontracted haulier)
  takingOverPlace       Json     // Place {address, city, postcode, countryIso2, lat?, lon?}
  deliveryPlace         Json     // Place + openingHours?
  plannedPickupDate     DateTime
  goods                 Json     // GoodsLine[]
  tractorPlate          String?
  trailerPlate          String?
  dangerousGoods        Boolean  @default(false)
  consigneeAcceptsDigital Boolean @default(true)
  agreements            String?  // box 16
  payments              Json?    // box 17
  cod                   Json?    // box 19 {amount, currency}
  createdAt             DateTime @default(now())
  updatedAt             DateTime @updatedAt
  cmrs                  CmrRecord[]
}

model CmrRecord {
  id             String   @id @default(cuid())
  publicId       String   @unique            // short human ID, e.g. "CMR-7F3K-92QD" (receipt number)
  origin         Origin                       // PAPER | DIGITAL
  captureMoment  CaptureMoment?               // paper only
  stage          Stage                        // DRAFT | ISSUED | DELIVERED | CLOSED (digital); CAPTURED for paper
  reviewStatus   ReviewStatus                 // PROCESSING | NEEDS_REVIEW | APPROVED | REJECTED
  orderId        String?
  order          Order?   @relation(fields: [orderId], references: [id])
  matchStatus    MatchStatus                  // MATCHED | SUGGESTED | UNMATCHED
  matchScore     Float?
  currentVersion Int      @default(0)
  flags          Json     // Flag[] (see §9.6)
  routeCheck     Json?    // RouteCheckResult (§11)
  extraction     Json?    // raw model output + timings + model id
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  versions       CmrVersion[]
  files          FileRef[]
  events         AuditEvent[]
  shareLinks     ShareLink[]
}

model CmrVersion {
  id          String   @id @default(cuid())
  cmrId       String
  versionNo   Int
  data        Json     // CmrFields (§8), with per-field {value, confidence, source}
  dataHash    String   // sha256 of canonical JSON of data
  reason      String   // "extracted" | "user_confirmed" | "office_edit" | "prefill" | "pickup_completed" | "delivered"
  actor       Json     // Actor
  createdAt   DateTime @default(now())
  @@unique([cmrId, versionNo])
}

model FileRef {
  id        String   @id @default(cuid())
  cmrId     String
  kind      FileKind // ORIGINAL_PAGE | SIGNATURE_SENDER | SIGNATURE_CARRIER | SIGNATURE_CONSIGNEE | DAMAGE_PHOTO | PDF
  page      Int?
  mime      String
  sha256    String
  blobId    String
  bytes     Int
  createdAt DateTime @default(now())
}

model Blob { id String @id @default(cuid()) data Bytes }

model AuditEvent {
  id        String   @id @default(cuid())
  cmrId     String
  seq       Int                      // 1..n per cmr
  type      String                   // see §14
  actor     Json
  payload   Json
  at        DateTime @default(now())
  prevHash  String                   // "GENESIS" for seq 1
  hash      String                   // sha256(prevHash + canonical({seq,type,actor,payload,at}))
  @@unique([cmrId, seq])
}

model ShareLink {
  token     String   @id             // 32 bytes random, base64url
  cmrId     String
  scope     ShareScope               // VIEW | DRIVER_EDIT | SIGN_SENDER | SIGN_CONSIGNEE
  expiresAt DateTime
  revokedAt DateTime?
  createdAt DateTime @default(now())
}

model CaptureLink { token String @id; label String; orderHint String?; expiresAt DateTime? } // posted at docks as QR
model ApiKey { id String @id @default(cuid()); name String; hash String @unique; createdAt DateTime @default(now()); revokedAt DateTime? }
model WebhookSubscription { id String @id @default(cuid()); url String; events String[]; secret String; active Boolean @default(true) }
model WebhookDelivery { id String @id @default(cuid()); subscriptionId String; event String; payload Json; attempts Int @default(0); lastStatus Int?; nextAttemptAt DateTime?; deliveredAt DateTime? }
```

`Actor` = `{ kind: "field_user" | "office_user" | "api_client" | "system", label: string, deviceId?: string, ip?: string, geo?: {lat, lon, accuracyM} }`. Field users type a name once; it is stored in localStorage with a random `deviceId`. **The hash chain carries only a pseudonymous `actorRef`** (plus `kind`); the readable label, IP and geo live in a mutable `ActorProfile` table so GDPR erasure does not break verification.

---

## 8. CMR field schema (`lib/cmr/schema.ts`)

Each leaf value is wrapped: `Field<T> = { value: T | null, confidence: number (0..1), source: "prefill" | "typed" | "handwritten" | "stamp" | "user" | "office" | "absent" }`.

Keys are semantic. Each one documents its IRU 2007 box, legacy box and Convention article.

| Key | IRU 2007 box | Legacy box | Article | Type |
|---|---|---|---|---|
| `sender` | 1 | 1 | 6(1)(b) | Party {name, address, postcode, city, countryIso2} |
| `consignee` | 2 | 2 | 6(1)(e) | Party |
| `takingOver` | 3 | 4 | 6(1)(d) | {place: Place, date, arrivalTime, departureTime} |
| `delivery` | 4 | 3 | 6(1)(d) | {place: Place, openingHours} |
| `senderInstructions` | 5 | 13 | 6(1)(j), 6(2) | string |
| `carrier` | 6 | 16 | 6(1)(c) | Party |
| `successiveCarriers` | 7 | 17 | 34–35 | Party[] |
| `carrierReservations` | 8 | 18 | 8(2), 9(2) | {present: bool, text, countersignedBySender: bool} |
| `documentsHandedOver` | 9 | 5 | 6(2)(g), 11 | string[] |
| `goods` | 10–15 | 6–12 | 6(1)(f–h), 22 | GoodsLine[] {marks, packages:int, packing, nature, statNo, grossWeightKg:number, volumeM3:number, adr:{unNumber, class, packingGroup}} |
| `agreements` | 16 | 19 | 6(2)(d,f), 6(3) | string |
| `payments` | 17 | 14, 20 | 6(1)(i) | {payer: "sender"|"consignee"|"other"|null, text} |
| `otherIndications` | 18 | — | 6(3) | {tractorPlate, trailerPlate, customsDocNo, dsvOrderRef} |
| `cashOnDelivery` | 19 | 15 | 6(2)(c), 21 | {amount:number, currency} |
| `established` | 21 | 21 | 6(1)(a) | {place, date} |
| `senderSignature` | 22 | 22 | 5(1) | Signature {present, stampPresent, signerName?, signedAt?, fileId?} |
| `carrierSignature` | 23 | 23 | 5(1) | Signature |
| `consigneeReceipt` | 24 | 24 | 13(1), 30 | Signature + {place, date, arrivalTime, departureTime, reservationsPresent, reservationsText} |
| `meta` | — | — | — | {cmrPrintedNumber, formLayout: "IRU2007"|"LEGACY24"|"OTHER", languageDetected} |

Box 20 (the CMR statement) is pre-printed. The PDF always prints it; it is not a field.

**Key fields** (the fields the back office checks first; no longer shown on the phone, §24.4):
- `dsvOrderRef`
- `consignee.name`
- `delivery.place.city` and `delivery.place.countryIso2`
- the sum of `goods.packages` and the sum of `goods.grossWeightKg`
- `consigneeReceipt.present`, `consigneeReceipt.stampPresent`, `consigneeReceipt.date`
- `carrierReservations.present`, `consigneeReceipt.reservationsPresent`

---

## 9. Module B: digitize a paper CMR

### 9.1 Entry
- **FR-B-01 (must)** `/s/{captureToken}` opens the scan flow without login. Capture tokens are printed as QR codes (back office → "Capture QR codes" page, printable A4 sheet). An optional `?order=` pre-selects the order hint.
- **FR-B-02 (must)** First visit: the user picks a language (auto-detected from the browser, switchable as language names, no flags) and types their name once. A `deviceId` is generated and stored.
- **FR-B-03 (must)** The user picks a capture moment with three large buttons: "Delivery (signed by receiver)" [default and highlighted], "Pickup / first contact", "Arrival at DSV terminal".

### 9.2 Capture
- **FR-B-04 (must)** Baseline capture is `<input type="file" accept="image/*" capture="environment">` (most reliable on iOS). **Should:** a live viewfinder via `getUserMedia` with an A4 frame overlay and a tap-to-shoot button.
- **FR-B-05 (must)** 1–4 pages per record (front, back, attachments). Pages can be reordered and deleted before submitting.
- **FR-B-06 (must)** Client-side quality check per page:
  - Laplacian variance on a 512 px downscale for blur
  - mean luminance for too dark or too bright
  - minimum short side of 1000 px
  The gate is strict (§24.4). On failure the sheet names every failed check and why it matters. *Retake photo* is the primary action and Escape also means retake. Keeping a failed photo takes two deliberate steps: *Send anyway*, then *Yes, keep this photo*. A kept photo shows a visible warning in the page list, is logged as a quality override in the `captured` event and raises `QUALITY_OVERRIDE` in the back office. **The thresholds in `lib/client/quality-thresholds.ts` are still uncalibrated on real phone photos** (calibration is Phase 4); no new numbers were added. After the gate (a photo that passed or was deliberately kept) the driver sees the photo check screen for that photo: the whole photo, never cropped, with a fixed rectangular 3x magnifier at its bottom right, the four quality requirements and one box to tick per photo (§24.6).
- **FR-B-07 (must)** Client-side preprocessing: fix EXIF orientation, resize so the long side is ≤ 2400 px, JPEG quality 0.85. **Could:** perspective crop.
- **FR-B-08 (must)** Offline queue: captures go to IndexedDB with status. Upload retries on the `online` event, on app open and with exponential backoff. Use Background Sync where supported, since iOS Safari has none. The UI shows "Waiting for signal – will send automatically".

### 9.3 Upload and extraction
- **FR-B-09 (must)** `POST /api/internal/captures` (multipart): pages, moment, actor, optional orderHint and geo. The server:
  1. stores the files with sha256
  2. creates a `CmrRecord` (origin PAPER, stage CAPTURED, reviewStatus PROCESSING)
  3. writes the audit event `captured`
  4. enqueues `extract`
  5. returns `{publicId, statusUrl}`

  The multipart field `attestation` (JSON `{qualityOk: true, signed: true, moment, at}`) is required: a missing field, a flag that is not `true`, malformed JSON or a `moment` different from the form `moment` is answered with 400 `VALIDATION_ERROR` and creates nothing. It is stored in `CmrRecord.meta` and in the `captured` event (§24.5).
- **FR-B-10 (must)** The extraction worker calls the OpenRouter chat-completions API (OpenAI-compatible, Claude vision model) with all pages as base64 image parts and a **forced tool call** (`tool_choice` set to the function) whose JSON-schema parameters equal §8, where every leaf is `{value, confidence, source}`. The prompt rules are:
  - Map by **label meaning**, not box number. Name the IRU 2007 and legacy layouts and say that labels may be in any language.
  - Output `null` with `confidence` ≤ 0.2 for unreadable or absent values. **Never guess.**
  - Report signature and stamp presence separately for boxes 22, 23 and 24.
  - Copy reservations text verbatim, in its original language, plus an English gloss in `reservationsTextEn`.
  - Look for a DSV order reference anywhere: box 18, box 5, barcodes or labels. The pattern hint comes from the env `DSV_ORDER_REF_REGEX`.
  - Normalize dates to ISO 8601, weights to kg and countries to ISO-3166 alpha-2.
- **FR-B-11 (must)** Store the raw tool output, model ID, token usage and latency in `extraction`. Create version 1 (reason `extracted`) and the audit event `extracted`.
- **FR-B-12 (should)** On an API error or schema violation, retry once at a lower image resolution. Then mark the record `NEEDS_REVIEW` with the flag `EXTRACTION_FAILED`.

### 9.4 Validation and matching (`lib/validation`)
- **FR-B-13 (must)** Field rules lower the confidence (to `min(conf, 0.3)`) and add issues:
  - dates are plausible: within −120 to +7 days of capture; `consigneeReceipt.date` ≥ `takingOver.date`
  - weights > 0 and < 44,000 kg
  - packages are a positive integer
  - countries are valid ISO codes
  - plates match the loose pattern `^[A-Z0-9 -]{4,12}$`
- **FR-B-14 (must)** Order matching, in this order:
  1. Exact `dsvOrderRef` match → MATCHED with score 1.0.
  2. Otherwise a candidate score over orders with `plannedPickupDate` within ±10 days:
     - consignee name similarity (trigram) 0.4
     - delivery postcode/city 0.2
     - plate 0.2
     - sender name 0.1
     - packages/weight within 5 % 0.1
     If the score ≥ 0.8 and the gap to the second-best candidate is ≥ 0.15 → MATCHED. If the score ≥ 0.5 → SUGGESTED (top 3 stored). Else → UNMATCHED.
- **FR-B-15 (must)** After a match, compare the extracted data with the order: consignee, delivery city, packages and weight (±5 %). Mismatches become issues on those fields.

### 9.5 After sending on the phone
- **FR-B-16 (must)** No wait after Send, and Send is only enabled after every page was confirmed on the photo check screen and the signature box is ticked (§24.6, hint "Tick the signature box to send"): the done screen appears as soon as the upload is acknowledged (or, offline, once the queued capture was sent and acknowledged) and the receipt number is shown. The extraction runs in the background and the driver never sees its result. The status page `/status/{statusToken}` (the unguessable statusToken is the key, never the publicId; SPEC §24.1) polls `GET /api/internal/captures/{statusToken}` and shows *in review*, *approved* or *rejected with the reason* and *Scan again*. The status document carries receipt, capture time, page count and the decision only (§24.4).
- **FR-B-17 (retired 2026-11-03)** There is no confirm screen on the phone any more. Key fields are checked and corrected only in the back office (office edits, each a new version, §12 and §24.4). The phone neither edits nor acknowledges extracted fields; a subcontracted driver's claims about the fields do not enter the record. (The one confirmation before Send, §24.5, is recorded as a claim, never as field data.)
- **FR-B-18 (must)** Done screen right after Send: the big receipt number `publicId`, a QR code of the verify link, a *Check status* link to the status page and the text "Keep this number as proof that you submitted the CMR" plus "The office checks the document". A phone without a saved contact also gets the contact sheet over this screen (see 24.8).
- **FR-B-19 (must)** No phone hint after Send and no driver input about the content of box 24. The driver's confirmation before Send that the CMR is signed (§24.5) is recorded but never counts as evidence. The server raises the blocking flag `POD_INCOMPLETE` when a delivery document shows no receiver signature or stamp in box 24 (document evidence from the extraction only; a value typed by a person, source `user`, never counts as evidence). The back office sees the flag and cannot approve the record until a clerk resolves it.

### 9.6 Flags and approval
Flags: `{code, severity: "info"|"warn"|"block", message, field?}`.

| Code | Trigger | Severity |
|---|---|---|
| `POD_INCOMPLETE` | delivery and no box-24 signature or stamp in the document | block |
| `POD_SIGNATURE_DISPUTED` | retired 2026-11-03, no longer raised; kept so older records still render and filter | warn |
| `RESERVATIONS_LOADING` | `carrierReservations.present` | warn (→ claims) |
| `RESERVATIONS_DELIVERY` | `consigneeReceipt.reservationsPresent` | warn (→ claims) |
| `ORDER_UNMATCHED` / `ORDER_SUGGESTED` | from matching | block / warn |
| `DATA_MISMATCH` | an order comparison failed | warn |
| `LOW_CONFIDENCE` | any key field below threshold and not user-confirmed | warn |
| `CUSTOMS_BORDER` | route check shows an EU external border | info |
| `QUALITY_OVERRIDE` | user kept a photo that failed the quality check | info |
| `EXTRACTION_FAILED` | worker failure | block |

- **FR-B-20 (must)** (Amended by 24.15 on 2026-12-01: a record that matches exactly one DSV order with a confidence of at least 0.80 and has no hard-stop flag is approved by the system; the text below describes the clerk path, which still applies to everything else and to every reopened record.) Always human approved. The system only validates, flags and suggests (the order match from the printed DSV order reference stays a suggestion; the office links or fills the order). Every record with a finished extraction becomes NEEDS_REVIEW with the webhook `cmr.needs_review`. Only a back-office user can approve: that writes the audit event `approved` (actor `office_user`) and the webhook `cmr.approved`, so `cmr.approved` only follows a human decision. Blocking flags prevent approval. A clerk reject is sticky. A clerk approval holds only for the data it covered: if a field value, the order link or match changes, or a blocking flag appears, the record returns to NEEDS_REVIEW (audit event `reopened`, webhook `cmr.needs_review`) and a clerk approves again (§24.9); flag refreshes that change none of these leave it approved. The mutation kernel refuses an approval by any non-office actor (§24.4).
- **FR-B-21 (should)** Run the route checker on paper records too (countries from boxes 3 and 4) to set `CUSTOMS_BORDER`. The result is informational only.

---

## 10. Module A: create a digital CMR

- **FR-A-01 (must)** Create a draft from an order: back office "Orders → Create CMR", or `POST /api/v1/cmrs {dsvOrderId}`. The pre-fill maps Order → §8 fields with `source: "prefill"`, confidence 1.0, covering boxes 1, 2, 3 (planned place and date), 4, 5, 6, 9, 10–15, 16, 17, 18, 19 and 21. The record is version 1 (reason `prefill`), stage DRAFT, and the route check is enqueued.
- **FR-A-02 (must)** Generate a `DRIVER_EDIT` share link (expires 14 days after the planned pickup). It can be shown as a QR code, copied or emailed/texted (a `mailto:` / `sms:` link is fine).
- **FR-A-03 (must)** Driver screen `/c/{token}`:
  - **Top:** the route verdict banner (green/amber/red with a one-line reason; tap for details).
  - **Paper view:** a compact grid that mirrors the IRU 2007 layout with all 24 boxes. Box states: pre-filled (grey, check icon), to do (blue outline), done (green), not applicable (hatched). Tapping a box opens its editor.
  - **Guided mode** (default button "Start pickup"): a stepper through only the remaining tasks:
    1. **Check pre-filled data**: one screen listing boxes 1, 2, 4, 9, 10–15, 16, 17, 19 with a "Correct" toggle per box. Corrections are allowed but marked `source: "user"`.
    2. **Times (box 3)**: the date and the arrival/departure times, each with a "Now" button.
    3. **Plates (box 18)**: pre-filled, editable.
    4. **Reservations (box 8)**: "No reservations" or pick from standard phrases (multi-select) plus free text plus 0–6 damage photos. Standard phrases: "Goods loaded by sender – contents not checked", "Sealed container/trailer – contents not checked", "Packaging damaged", "Number of packages not checked", "Goods wet", "Pallets damaged", "Weather prevented check". Translated, stored in EN plus the UI language.
    5. **Sender countersigns reservations** (only if any): checkbox plus box-22 signature.
    6. **Sender signature (box 22)**: hand the phone over, typed name plus signature_pad, or "Company stamp only" plus a photo of the stamp.
    7. **Carrier signature (box 23)**: always last. The screen states "Sign only after the checks".
  - **Issue**: a summary, then "Issue CMR". The record moves to stage ISSUED, a version is created (reason `pickup_completed`), the PDF is generated and the audit event `issued` is written.
- **FR-A-04 (must)** If the route verdict is `PRINT_REQUIRED`, the issue screen shows a red box: "This route needs a paper CMR. Print, sign on paper, keep it with the goods." It offers a *Print now* button and an acknowledgement checkbox. The record gets the flag `PAPER_ORIGINAL_REQUIRED`. `PRINT_RECOMMENDED` shows an amber note with an optional print.
- **FR-A-05 (must)** Sharing after issue:
  - **QR**: full screen, encodes the `/v/{viewToken}` URL.
  - **Email**: a form with recipient(s); the server sends the PDF attachment plus the view link (SMTP or Resend). Without email config, fall back to `mailto:` with the link.
  - **Print**: open the PDF in a new tab and call `window.print()`. Also provide a "Download PDF" button. Show the help text "Choose your printer in the print dialog (AirPrint / Mopria)". **There is no in-app printer discovery** (browsers do not allow it).
- **FR-A-06 (must)** Delivery: the same driver link shows "Deliver". The consignee completes box 24 on the driver's phone: typed name, signature or stamp photo, place (pre-filled), date and times ("Now"), and "Reservations at delivery?" (standard phrases plus text plus photos). The driver can instead generate a `SIGN_CONSIGNEE` link or QR code for the consignee's own phone. Result: stage DELIVERED, a version (reason `delivered`), the audit event `delivered`, the webhook `cmr.delivered`, and automatic back-office processing (the record lands in review like any other; approval stays a clerk action, §9.6 and §24.4, and a digital box 24 counts as present).
- **FR-A-07 (should)** Drafts are cached offline: the driver flow works offline after the first load, and signatures and steps are queued.
- **FR-A-08 (must)** Every change after issue creates a new version; the issued version is never edited in place. The PDF footer shows the version number.

### 10.1 PDF (`lib/pdf`)
- **FR-P-01 (must)** A4 portrait CMR layout following the IRU 2007 box grid, with box numbers and short EN labels (plus the UI language as a second line when it is not EN). It includes:
  - the box-20 statement: "This carriage is subject, notwithstanding any clause to the contrary, to the Convention on the Contract for the International Carriage of Goods by Road (CMR)"
  - signature images embedded in boxes 22, 23 and 24
  - a footer: `publicId`, version, issued at (UTC), `SHA-256: <first 16 hex>…`, a QR code to `/v/{viewToken}`, and "Digital CMR (eCMR-ready) generated by <app name>"
- **FR-P-02 (must)** For paper-origin records, the PDF has a cover page (extracted key data, flags, hashes) followed by the original page images.

---

## 11. Route checker

### 11.1 Inputs
`{ takingOver: Place, delivery: Place, transportDate: ISO date, dangerousGoods: bool, consigneeAcceptsDigital: bool, transitOverride?: string[] }`

### 11.2 Pipeline (`lib/route`)
- **FR-R-01 (must)** Geocode each place with the ORS geocoding search (structured: street, postcode, city, country). Cache by normalized address (DB table `GeoCache`). Without coordinates, fall back to `countryIso2` only and set `routeQuality: "countries_only"`.
- **FR-R-02 (must)** Route with ORS directions, `driving-hgv` profile, GeoJSON output, and `extra_info: ["waycategory"]` to detect ferries if available. Store the distance, duration and a simplified geometry (Douglas-Peucker, ~200 points) for display. Cache by coordinate pair for 7 days.
- **FR-R-03 (must)** Countries crossed:
  1. Load Natural Earth 1:50m admin-0 polygons once at startup. Use the property **`ISO_A2_EH`** (`ISO_A2` is `-99` for some countries such as FR and NO).
  2. Build a bbox index.
  3. Walk the full route geometry and sample a point every 1 km (Turf `along`).
  4. Run point-in-polygon for each sample.
  5. Produce an ordered list of country segments with their length.
  A country counts as **transit** if its total length on the route is ≥ 2 km and it is neither the start nor the end country. Points at sea (no polygon) mark a ferry or sea segment.
- **FR-R-04 (must)** The user (driver or office) can edit the transit list as chips: add or remove. The override is stored and audited (`route_override`), and the verdict is recomputed.
- **FR-R-05 (should)** Route map on the details screen (demoted from must, 2026-11-02; the pure rules engine, recorded/cached routes and verdict banner are the must; ORS ferry detection from `waycategory` is also *should*, and ferry bit 8 also flags shuttle trains such as Eurotunnel): Leaflet with OSM tiles and the polyline, with country chips below.

### 11.3 Rules engine (pure function, `evaluateRoute(input, data) → RouteCheckResult`)
Verdict = the maximum of rule outcomes. Flags are separate from the verdict.

| ID | Condition | Outcome | Message (EN, i18n key) | Basis |
|---|---|---|---|---|
| R1 `ENDPOINT_NOT_PARTY` | the start or end country is not a party with `inForceDate` ≤ transportDate | PRINT_REQUIRED | "{country} is not (yet) a party to the e-CMR Protocol on {date}. A paper CMR is needed." | e-CMR Protocol; conservative practice |
| R2 `FUTURE_PARTY` | as R1, but the country becomes a party after transportDate | PRINT_REQUIRED (adds the date) | "{country} joins the e-CMR Protocol on {inForceDate}." | Protocol Art. 8(2) |
| R3 `TRANSIT_EU_NON_PARTY` | a transit country is an EU member and not a party | DIGITAL_OK + note (configurable via `EU_TRANSIT_OK`, default true; when false → PRINT_RECOMMENDED) | "Transit through {country}: digital CMR accepted at roadside checks under Directive (EU) 2020/1057 (industry reading). Keep the PDF available offline." | Directive 2020/1057 as read by TransFollow |
| R4 `TRANSIT_NON_EU_NON_PARTY` | a transit country is neither EU nor a party | PRINT_REQUIRED | "Transit through {country}, which is not a party." | conservative |
| R5 `DOMESTIC` | start == end country | PRINT_RECOMMENDED | "Domestic transport: the CMR Convention does not apply (Art. 1); national rules decide." | CMR Art. 1 |
| R6 `DANGEROUS_GOODS` | dangerousGoods | PRINT_RECOMMENDED | "Dangerous goods: check ADR transport document requirements." | ADR (separate regime) |
| R7 `CONSIGNEE_NO_DIGITAL` | !consigneeAcceptsDigital | PRINT_RECOMMENDED | "Consignee does not accept a digital box 24." | practice |
| F1 `EU_EXTERNAL_BORDER` | the sequence of countries includes an EU ↔ non-EU transition | flag `CUSTOMS_BORDER` | "Route crosses the EU external border: customs documents required." | — |
| F2 `FERRY` | a ferry or sea segment detected | flag `FERRY` (info) | "Route includes a ferry crossing." | — |
| F3 `RULES_STALE` | today − `checkedOn` > `RULES_STALE_DAYS` (default 90) | flag (warn banner) | "Legal data last checked on {date}." | — |
| F4 `EFTI_INFO` | transportDate ≥ 2027-07-09 and every country is in the EU | flag (info) | "From 9 July 2027 EU authorities must accept eFTI data via certified platforms." | Reg. (EU) 2020/1056 |

The result:
```
{ verdict, reasons: [{ruleId, outcome, message, params, basis, sourceUrl}], flags: [...],
  countries: { start, end, transit: [{iso2, km}], ferry: bool },
  route: { distanceKm, durationH, quality: "routed"|"countries_only", overridden: bool },
  dataVersion: { ecmrPartiesCheckedOn, rulesVersion }, evaluatedAt }
```
- **FR-R-06 (must)** The UI always shows "Advisory, not legal advice" and the data date.
- **FR-R-07 (must)** `POST /api/v1/route-check` exposes the engine statelessly.

### 11.4 Data files
- `data/ecmr-parties.json` is **provided**: 42 parties with `instrumentDate` and `inForceDate` (= instrument + 90 days, not before 2011-06-05), plus Belgium under `signedNotRatified`. **Verify against the UN Treaty Collection before the demo.**
- `data/eu-members.json`: `["AT","BE","BG","HR","CY","CZ","DK","EE","FI","FR","DE","GR","HU","IE","IT","LV","LT","LU","MT","NL","PL","PT","RO","SK","SI","ES","SE"]` with `checkedOn`.
- EU members that are **not** e-CMR parties (handy for tests): BE, HR, CY, IE, MT.

---

## 12. Back office

- **FR-O-01 (must)** Login with env-defined users (`BACKOFFICE_USERS="alice:pw:clerk,bob:pw:admin"`), password hashes created at seed time, and session cookies. Roles: `clerk` (review, approve, edit) and `admin` (plus API keys, webhooks, capture QR codes, settings).
- **FR-O-02 (must)** Inbox table with columns: publicId, origin, moment/stage, order, consignee, delivery city, created, review status and flag chips. Filters: status, flag, origin, moment, date range, free-text search. Default view: "Needs review".
- **FR-O-03 (must)** Detail page:
  - **Left:** the original page images (zoom, rotate) or, for digital records, the rendered PDF.
  - **Right:** the §8 fields grouped by box with confidence colors (green ≥ 0.9, amber ≥ 0.6, red below), inline edit (creates a version, reason `office_edit`) and an order match panel (accept a suggestion or search orders).
  - **Tabs:** Flags, Route check (map plus reasons), Versions (diff between versions), Audit trail (chain status badge).
  - **Actions:** Approve, Reject (reason required), Download PDF, Copy API link.
  - **Driver contact:** a block with Call, WhatsApp and mailto links, or "No contact given by the driver" (see 24.8).
- **FR-O-04 (must)** Orders page: list the seeded orders, create a CMR (Module A), show the linked CMRs.
- **FR-O-05 (must)** Capture QR codes page: create capture links (label, e.g. "Terminal Venlo – Dock 3") and print an A4 sheet with a big QR code and instructions in 4 languages.
- **FR-O-06 (must)** KPI header: records today, approved automatically today (24.15), median minutes from capture to approval, open reviews by flag.
- **FR-O-07 (should)** CSV export of the filtered list.

---

## 13. External API and webhooks

- **FR-API-01 (must)** Base `/api/v1`, JSON, auth `Authorization: Bearer <apiKey>` (keys stored as sha256 hashes). Errors use `{error: {code, message, details?}}` with proper HTTP status codes.
- **FR-API-02 (must)** Endpoints:

| Method and path | Body / query | Response |
|---|---|---|
| `POST /orders` | Order (upsert by `dsvOrderId`) | Order |
| `GET /orders/{dsvOrderId}` | — | Order plus linked CMR ids |
| `POST /cmrs` | `{dsvOrderId}` | `{id, publicId, driverLink, driverQrPngUrl}` |
| `GET /cmrs` | `status, flag, origin, orderId, since, cursor, limit≤100` | paged list (summary) |
| `GET /cmrs/{id}` | — | full record: current fields, flags, route check, match, hashes, file list |
| `GET /cmrs/{id}/versions` | — | versions with dataHash |
| `GET /cmrs/{id}/files/{fileId}` | — | binary |
| `GET /cmrs/{id}/pdf` | — | PDF of the current version |
| `GET /cmrs/{id}/events` | — | audit events |
| `GET /cmrs/{id}/verify` | — | `{valid: bool, brokenAtSeq?: int, versionsValid: bool, filesValid: bool}` |
| `POST /cmrs/{id}/approve` | `{note?}` | record |
| `POST /cmrs/{id}/reject` | `{reason}` | record |
| `POST /route-check` | §11.1 input | RouteCheckResult |
| `POST /webhooks` / `GET /webhooks` / `DELETE /webhooks/{id}` | `{url, events[]}` | subscription with secret (shown once) |

- **FR-API-03 (must)** Webhook events: `cmr.captured`, `cmr.extracted`, `cmr.needs_review`, `cmr.approved`, `cmr.rejected`, `cmr.issued`, `cmr.delivered`, `cmr.flagged`.
  - Payload: `{id, type, occurredAt, data: {cmrId, publicId, reviewStatus, stage, orderId, flags}}`.
  - Header `X-CMR-Signature: t=<unix>,v1=<hex hmac_sha256(secret, t + "." + body)>`.
  - Up to 6 retries on an app-controlled schedule [60, 120, 240, 480, 960, 1920] s (each attempt is a new pg-boss job with `startAfter`; pg-boss's jittered `retryBackoff` is not used). The exact body string is stored once and never re-serialised. The `WebhookDelivery` row is the delivery log. Subscription URLs pass an SSRF guard.
- **FR-API-04 (must)** OpenAPI 3.1 generated from the zod schemas (`zod-to-openapi`), served at `/api/v1/openapi.json`, with a docs UI at `/api-docs` (Scalar or Swagger UI).
- **FR-API-05 (should)** Field names follow §8. A mapping table to the Fraunhofer IML / Open Logistics Foundation eCMR data model goes in `docs/` (best effort).

---

## 14. Trust and audit

- **FR-T-01 (must)** Canonical JSON = keys sorted recursively, no whitespace, UTF-8 (implement it or use `canonicalize`). `dataHash = sha256(canonical(data))`.
- **FR-T-02 (must)** `appendEvent(cmrId, type, actor, payload)` runs in a transaction:
  1. lock the parent `CmrRecord` row (`SELECT … FOR UPDATE`, or `pg_advisory_xact_lock`); locking the last event does not protect the first insert. `@@unique([cmrId, seq])` stays as a backstop
  2. `seq = last.seq + 1`
  3. `prevHash = last.hash` (or `"GENESIS"`)
  4. `at` is generated in application code at millisecond precision and the exact stored ISO string is hashed (never a DB default)
  5. `hash = sha256(canonical({v:1, cmrId, seq, type, actor, payload, at, prevHash}))` (RFC 8785 via `canonicalize`, values JSON-round-trip normalised first)

  All writes go through one mutation kernel (`lib/cmr/service.ts` `mutate()`) that appends versions, events, projection columns, webhook delivery rows and jobs in one transaction. `headSeq/headHash` are published in the receipt, webhooks, PDF footer and `GET /cmrs/{id}`. The chain is **tamper-evident, not tamper-proof**. Acceptance test: 20 parallel `mutate()` calls give seq 1..N with a valid chain after a real DB round-trip.

  Event types: `captured`, `extracted`, `confirmed`, `office_edit`, `matched`, `route_checked`, `route_override`, `prefilled`, `signed_sender`, `signed_carrier`, `issued`, `printed`, `shared_email`, `delivered`, `approved`, `rejected`, `reopened`, `flag_added`, `pdf_generated`. The payload includes the relevant hashes (file sha256, version dataHash).
- **FR-T-03 (must)** `verifyChain(cmrId)` recomputes all hashes and also rechecks every version's `dataHash` and every file's sha256. It also ties these to the outside: the events must end at `CmrRecord.headSeq` / `headHash` (so deleting the last events, or all of them, fails), every version must match the `version {versionNo, dataHash}` fingerprint in exactly one event (numbers run 1..N), and the stored original pages must match `pages[].sha256` of the `captured` event. The verdict lists which check failed (`chain`, `head`, `versions`, `versionAnchors`, `files`, `fileAnchors`); a record without versions, or whose events carry no pages list (legacy shape), is not flagged for the part it has nothing to compare (CR-01, 2026-11-09).
- **FR-T-04 (must)** Public verify page `/v/{viewToken}`: key data, version, issued at, hashes, chain status (✓ / ✗), page images or PDF, and the legal label (verified digital copy or digital CMR, eCMR-ready).
- **FR-T-05 (must)** No UPDATE or DELETE on `AuditEvent`, `CmrVersion` or `FileRef` from application code. Add a DB trigger that rejects them (migration).
- **FR-T-06 (must)** A test script `scripts/tamper-demo.ts` modifies an event payload directly in the DB to show that `/verify` fails.

---

## 15. Non-functional requirements

- **NFR-01 Performance.** Median capture-to-extracted time < 30 s and p95 < 60 s for 2 pages. Driver pages: first load < 3 s on 4G (Lighthouse mobile ≥ 80).
- **NFR-02 Devices.** Chrome Android ≥ 2021 devices, iOS Safari 16+. Test the camera input on both.
- **NFR-03 Offline.** The service worker (Serwist) caches the app shell for `/s/*` and `/c/*`. Captures and Module A steps are queued in IndexedDB.
- **NFR-04 Accessibility and UX.**
  - touch targets ≥ 48 px; base font 18 px on field pages
  - contrast WCAG AA, a high-contrast light theme (sunlight)
  - one primary action per screen
  - no reliance on color alone (icons plus text)
  - errors in plain words with the next step
- **NFR-05 i18n.** next-intl (cookie-based locale, no URL prefix so QR/share URLs stay stable) with **EN and DE complete everywhere; NL and PL cover the driver-facing screens only (capture flow, arrival page, status page, verify page, QR sheet) and are machine-translated with no human check** (decisions 2026-11-02, amended 2026-11-17, see 24.14); FR and RO keys present (may fall back to EN). The language picker shows names in their own language. Store the user's language on the actor.
- **NFR-06 Security.**
  - share and capture tokens use 32 random bytes and expire
  - rate-limit the public endpoints (per IP and token)
  - upload limits: 4 pages, 10 MB each, image MIME types only. **The original is the exact bytes received from the client**: hashed (sha256) on receipt and stored untouched; the server only validates (magic bytes, `sharp().metadata()`). Any resized or metadata-stripped copy (for the model, thumbnails) is a separate derived `FileRef`
  - CSP headers; API keys hashed; secrets only in env
- **NFR-07 Privacy (GDPR).**
  - EU region; data minimization (geo only with consent)
  - configurable retention (`RETENTION_DAYS`, default 3650, with a deletion job stubbed but disabled)
  - the AI provider is reached through OpenRouter under API terms; document in `docs/PRIVACY.md` which upstream provider serves the model, OpenRouter's data-logging and training settings (prefer zero-data-retention routing, no prompt logging) and that this must be re-checked before any real-data use
  - fixtures contain fake data only
- **NFR-08 Observability.** Structured logs (pino), and an extraction latency and accuracy log per record.
- **NFR-09 Quality.** TypeScript strict, ESLint, Prettier. CI (GitHub Actions) runs lint, typecheck, unit tests and e2e on the seeded DB.

---

## 16. Environment variables (`.env.example`)
```
DATABASE_URL=postgresql://cmr:cmr@localhost:5432/cmr
APP_BASE_URL=http://localhost:3000
OPENROUTER_API_KEY=
EXTRACTION_MODEL=                              # a free non-Anthropic OpenRouter vision slug, locked by docs/EVAL.md (24.14); no ~latest alias
EXTRACTION_TOOL_CHOICE=auto                    # forced | auto (auto for models that reject a forced tool call)
EXTRACTION_MODE=live                           # live | replay | mock (mock reads *.expected.json fixtures; replay re-scores recorded real responses, 24.14)
EXTRACTION_FALLBACK=none                       # none | replay (after a live transport error use the recorded answer, 24.14)
ORS_API_KEY=
DSV_ORDER_REF_REGEX=DSV-RD-\d{4}-\d{6}
CONFIRM_THRESHOLD=0.85                         # drives the LOW_CONFIDENCE flag and the amber fields in the back office
AUTO_APPROVE_MIN_MATCH=0.8                     # order match confidence at which the system approves a record (24.15); above 1 switches it off
EU_TRANSIT_OK=true
RULES_STALE_DAYS=90
BACKOFFICE_USERS=clerk:change-me:clerk,admin:change-me:admin
SESSION_SECRET=                                # required in production; dev fallback only for NODE_ENV development or test (24.10)
MAIL_FROM=cmr-demo@example.com
SMTP_URL=            # or RESEND_API_KEY=
RETENTION_DAYS=3650
CONTACT_RETENTION_DAYS=90                      # days a driver contact is kept after its last update or use (24.8)
EXTRACT_MAX_SWEEPS=3                           # sweeper re-enqueues of one stuck PROCESSING record before EXTRACTION_FAILED (24.10)
TRUSTED_PROXY_HOPS=1                           # trusted reverse proxies; client IP = Nth entry from the right of x-forwarded-for (24.10)
```

---

## 17. UI screens (checklist)

Field (mobile):
- Language and name
- Scan: moment → capture → quality gate → photo check (per photo) → pages and signature → uploading/queued → done/receipt with the one-time contact sheet (24.8; status page separate: `/status/{statusToken}`)
- Driver Module A: overview (paper grid plus route banner) → guided pickup steps → issue → share (QR, email, print) → delivery (box 24) → delivered
- Verify page

Office (desktop):
- Login → inbox → detail (tabs) → orders → create CMR → capture QR codes → API keys and webhooks → settings (thresholds read-only from env)

Design direction: calm, utilitarian and high-contrast. DSV-neutral (no DSV logo or brand imitation; use a neutral app name, e.g. "CMR Flow"). Paper-grid boxes use subtle borders and clear state colors.

---

## 18. Extraction design details
- System prompt: the role (logistics document clerk), the CMR box list with both numbering schemes (§8 table), the rules from FR-B-10, and 2 short examples of `null` vs. a value.
- Tool `submit_cmr_extraction`, input schema = §8 with wrapped fields, plus `pageNotes[]` (e.g., "page 2 is the terms on the back").
- Calibration: the model's self-reported confidence is not reliable. The final confidence for each field is `min(modelConfidence, ruleConfidence)`, and fields that conflict with the matched order are capped at 0.5.
- Cost and latency are logged per call. Images are sent at ≤ 2400 px.
- The `pnpm eval:extract` script runs over `fixtures/cmr-images/*` and compares with `*.expected.json`. It reports per-field exact-match accuracy, the false-signature rate and order-match accuracy. Target for the demo: key-field accuracy ≥ 90 % on typed fixtures and ≥ 75 % on handwritten ones.

---

## 19. Seed data and fixtures

**10 orders** (invented companies; dates relative to the seed run unless fixed):

| dsvOrderId | From → To | Special | Expected verdict and flags |
|---|---|---|---|
| DSV-RD-2026-100001 | Antwerp BE → Nuremberg DE | — | PRINT_REQUIRED (R1: BE not a party) |
| DSV-RD-2026-100002 | Hamburg DE → Poznań PL | — | DIGITAL_OK |
| DSV-RD-2026-100003 | Rotterdam NL → Leeds GB | ferry | DIGITAL_OK + CUSTOMS_BORDER + FERRY (+ R3 note if the router goes via BE/FR to Calais) |
| DSV-RD-2026-100004 | Stuttgart DE → Zürich CH | — | DIGITAL_OK + CUSTOMS_BORDER |
| DSV-RD-2026-100005 | Lyon FR → Barcelona ES | consigneeAcceptsDigital=false | PRINT_RECOMMENDED (R7) |
| DSV-RD-2026-100006 | Budapest HU → Belgrade RS | transport date **2026-10-30** | PRINT_REQUIRED (R2: RS from 2026-11-02) + CUSTOMS_BORDER |
| DSV-RD-2026-100007 | Budapest HU → Belgrade RS | transport date **2026-11-16** | DIGITAL_OK + CUSTOMS_BORDER |
| DSV-RD-2026-100008 | Duisburg DE → Lille FR | route via BE | DIGITAL_OK + R3 note (BE transit) |
| DSV-RD-2026-100009 | Linz AT → Ljubljana SI | dangerousGoods=true (UN 1993, class 3) | PRINT_RECOMMENDED (R6) |
| DSV-RD-2026-100010 | Cologne DE → Munich DE | domestic | PRINT_RECOMMENDED (R5) |

Rule unit tests use **fixed country lists** (no network): every row above, plus Zagreb HR → Vienna AT (R1: HR not a party) and a non-EU, non-party transit case (e.g. transit `BA`) → R4.

**Fixtures:** `scripts/make-fixture-cmrs.ts` renders filled CMR forms from the seed orders. It uses a handwriting-style open font (e.g. "Caveat", OFL) for driver and consignee entries and signatures, scribble signatures, and a stamp-like circle with text. It rasterizes them to JPEG with mild rotation and noise and writes `*.expected.json`. Variants per order:
- clean POD
- POD without box-24 signature
- POD with delivery reservations
- loading reservations
- legacy 24-box layout (≥ 2 orders)

The team adds ≥ 6 real phone photos of **printed fixtures** (not real CMRs) to test camera conditions.

---

## 20. Testing
- **Unit (Vitest):**
  - rules engine (all rows in §19 plus the stale-data case)
  - countries-crossed on recorded route geometries (store 3 GeoJSON routes as fixtures; no network in tests)
  - canonical JSON and the hash chain (append, verify, tamper detection)
  - matching scorer
  - field validators
  - pre-fill mapping
  - webhook signature
- **Integration:** the API endpoints against a test DB, with the extraction client mocked from fixtures' expected JSON.
- **E2E (Playwright, mobile viewport):**
  1. Scan a POD fixture → receipt at once → matched to its order at 1.0 → APPROVED by the system with no clerk (24.15); with `AUTO_APPROVE_MIN_MATCH=2` it waits in NEEDS_REVIEW and a clerk approves by hand.
  2. Scan a fixture without box 24 → receipt at once → NEEDS_REVIEW with POD_INCOMPLETE, approval refused.
  3. Module A full pickup → issue → delivery → NEEDS_REVIEW → approved by a clerk.
  4. Route banner for orders 100001 and 100002.
  5. Office edit → new version → verify OK.
  6. Tamper script → verify fails.

---

## 21. Demo script (10 minutes)
Rewritten 2026-11-17 around the arrival opening (24.12, 24.13, 24.14). The full script with what to say, what to click, the honest-claims list, the pre-pitch checklist and the fallback chain is `docs/DEMO.md`. The demo runs from the hosted instance after the admin demo reset (24.14).
1. **Problem** (30 s): show a crumpled paper CMR.
2. **Arrival QR and one picture** (about 3 min, order 100002): a truck arrives at a terminal gate; the driver scans the individual `/a/<token>` QR code (terminal and gate shown), the consignee signs box 24, the driver takes one picture, ticks readable and signed and sends → receipt at once → the back-office inbox shows the record in Needs review (target under 60 s, measured, see 24.14) matched to the order → the clerk approves.
3. **POD with reservations** (order 100008) → the claims flag in the review queue → approve after a look.
4. **Module A** (Phase 4, not part of the pitch, not built; nothing may suggest that digital CMR creation exists, 24.13). The original script was: Module A for order 100001 (Antwerp), route banner red "Belgium not a party" → print flow; order 100002 green → sign → QR → consignee signs box 24 → delivered → a clerk approves.
5. **API:** `curl` the record plus the webhook log; show the `/verify` chain ✓, run the tamper script, then ✗. The route checker (Route tab, advisory) is shown in the back office here.
6. **KPIs:** records today, median minutes from capture to approval and open reviews by flag.

---

## 22. Build order (milestones)
- **M0 Scaffold.** Next.js, TS strict, Tailwind, Prisma, docker-compose Postgres, pg-boss, next-intl skeleton (4 languages), ESLint/Prettier, Vitest, Playwright, CI, `render.yaml`, `.env.example`, `docs/PROGRESS.md`.
- **M1 Core domain.** Prisma schema and migrations including the immutability triggers, §8 zod schema, canonical JSON and the audit chain (tests), data files, rules engine (tests), seed orders.
- **M2 Module B backend.** Upload endpoint, storage, extraction worker with a mock mode (`EXTRACTION_MODE=mock` reads expected JSON), validation and matching, flags (approval by a clerk, or by the system at a match of at least 0.80, §24.15).
- **M3 Module B frontend.** Capture, strict quality gate, offline queue, immediate receipt and status page (§24.4).
- **M4 Back office.** Login, inbox, detail with versions and audit, approve/reject, orders, capture QR codes, KPIs.
- **M5 Route checker full.** ORS geocode and route, Natural Earth countries, overrides, map, banner component.
- **M6 Module A.** Pre-fill, driver link, paper grid, guided steps, signatures, issue, PDF, QR, email, print, delivery signing.
- **M7 API.** v1 endpoints, API keys, webhooks with HMAC and retries, OpenAPI docs.
- **M8 Hardening.** PWA and offline polish, i18n completion, security headers, rate limits, fixtures and eval script, e2e suite, deploy to Render (Frankfurt), demo data reset script.

---

## 23. Explicit don'ts
- Don't claim legal eCMR equivalence or eFTI certification anywhere in the UI or API docs.
- Don't add login or identity verification for field users.
- Don't overwrite original images, versions or audit events.
- Don't let the AI fill a field it cannot read; `null` beats a guess.
- Don't hard-code country rules; read them from `data/`.
- Don't use real names, plates, addresses or CMRs in the repo.
- Don't use DSV's logo or branding.

---

## 24. Amendments from project research (2026-11-02)

Source: `.planning/research/SUMMARY.md` (decisions approved by the user on 2026-11-02). Where this section conflicts with an earlier section, this section wins.

### 24.1 Data model additions (§7)
- `CmrRecord`: `statusToken` (unguessable, 32 random bytes; `publicId` is only a receipt number), `captureKey` (client UUID, unique; replayed uploads return the existing record: 200 vs 201), `draft Json?` (mutable Module A wizard working copy; versions are written only at issue/delivery), `pipelineState`, projection columns for the inbox (`flagCodes`, `consigneeName`, `deliveryCity`, `orderRef`, `capturedAt`, `decidedAt`).
- `ReviewStatus` gains `NONE` (digital drafts before delivery stay out of the review inbox).
- `ActorProfile` table (mutable; see §7 Actor note).
- Queues: `extract`, `route`, `webhook`, `email`. PDFs are rendered synchronously (no `pdf` queue).
- No `onDelete: Cascade` on immutable tables. Triggers: BEFORE UPDATE/DELETE row triggers plus BEFORE TRUNCATE statement trigger. Demo reset and the tamper script use `ALTER TABLE ... DISABLE TRIGGER USER` (Render's DB user is not a superuser); tests use a throwaway database.
- Worker: started from `instrumentation.ts` (nodejs runtime only) behind a `globalThis` singleton; job `expireInSeconds` 90 for `extract`, 30 for `webhook`; `RUN_WORKERS` env flag; a sweeper re-enqueues records stuck in `PROCESSING`.

### 24.2 Added requirements (gaps G1 to G7, all *must* unless noted)
- **FR-X-01 (G1)** Printed-and-resigned Module A CMRs: the PDF prints `publicId`; extraction reads it, and matching tries `publicId` first so a re-scanned paper original links to its digital record (paper-origin scan attached as a new file/version of the same CMR).
- **FR-X-02 (G2)** Orders carry a `podStatus` (NONE / CAPTURED / APPROVED); webhook payloads add `dsvOrderId`, `origin`, `captureMoment` and `podComplete` so DSV invoicing can tell POD approval from pickup approval.
- **FR-X-03 (G3)** The extraction tool schema has a `documentType` field; non-CMR images get flag `NOT_A_CMR` (block).
- **FR-X-04 (G4)** Duplicate detection: same file sha256, or same order ref + capture moment, adds a soft flag `DUPLICATE_SUSPECTED`.
- **FR-X-05 (G5)** Void/cancel of an issued digital CMR (new version, audit event `voided`, webhook `cmr.voided`).
- **FR-X-06 (G6)** The driver status page (`statusToken`) shows rejection reason and a re-scan action.
- **FR-X-07 (G7)** After delivery the final signed PDF is emailed to configured recipients and offered for storing on the device for roadside checks.

### 24.3 Decisions and demotions
- "Original image" = the exact bytes received (NFR-06 reworded above).
- Office-only CMR creation (§2).
- FR-R-05 map and ORS ferry detection are *should*; the pure rules engine on recorded/cached routes with the 10 seeded verdicts is the *must*.
- EN and DE complete; NL and PL for driver screens only, machine-translated, no human check (amended in 24.14).
- (Superseded by 24.4) Auto-approval is gated on independent signals (exact order-ref match, validators, order comparison, box-24 evidence); model confidence alone never approves. `POD_SIGNATURE_DISPUTED` is never auto-approved. The 10 % sampling of auto-approved records into review is deferred (Phase 1 decision D-16: none). The confirm screen shows the full page image (zoomable, no box-24 crop, D-15) with an explicit box-24 acknowledgement.
- One `legalLabels` module is the only source of status strings; a test forbids phrases such as "legally equivalent", "eFTI certified". The verify page says "Integrity check passed: this record has not changed since it was received".
- Tech pins: Node 24, TypeScript ~5.9.3, Prisma 7.10.1 (`prisma`, `@prisma/client`, `@prisma/adapter-pg`), pg-boss 12.x, zod 4.x, Next 16.x. Work from a short path on Windows (see `.planning/research/STACK.md`); `.gitattributes` forces `eol=lf`.
- Hosting for the demo: Render free tier plus keep-alive (user decision). Known risks: free web service sleeps after 15 min idle (keep-alive pinger required, worker stops when asleep), free Postgres expires after 30 days (recreate before the demo), outbound SMTP is blocked (use Resend over HTTPS).
- Render Free has no pre-deploy command, so migrations run in the start command (`pnpm prisma migrate deploy && pnpm db:seed && pnpm start`, `render.yaml`); the seed is idempotent. An external pinger (UptimeRobot or cron-job.org, every 5 minutes, at most 10) calls `/api/health` so the free web service does not sleep; the GitHub Actions cron in `.github/workflows/keepalive.yml` is a fallback only (not punctual). After a sleep the sweeper re-enqueues records stuck in `PROCESSING`. `APP_BASE_URL` must equal the public origin or every office POST fails the CSRF check. The Phase 1 deployment runs `EXTRACTION_MODE=mock`; runbook in `docs/DEPLOY.md`.
- Demo reset (`pnpm db:reset-demo`, requires `ALLOW_DEMO_RESET=true`) truncates captured records and history inside one transaction with the immutability triggers disabled and re-enabled in `finally`, purges queued jobs, keeps orders, capture links (printed QR codes stay valid), office users and API keys, then re-runs the seed. Email goes through a `Mailer` interface (Resend over HTTPS when `RESEND_API_KEY` is set, otherwise logged without body); it is not wired into any flow before Phase 4 (Module A).
- (Superseded by 24.4) Auto-approval details fixed in plan 01-08 (`lib/validation/evaluate.ts`): approval needs an exact printed order reference (a scored-only match never approves), no block or warn flag, an empty order comparison, no validator finding, a complete read (not partial), document type `cmr`, every relevant key field at or above `AUTO_APPROVE_THRESHOLD` or user-confirmed, and at delivery a box-24 signature or stamp that is `true` in the document. Of the two box-24 evidence fields one is enough; the other is exempt from the confidence checks. A box-24 value typed in by the person at the phone (source `user`) is a claim, not evidence: it gives `POD_SIGNATURE_DISPUTED`. A field that already has a `DATA_MISMATCH` is not flagged `LOW_CONFIDENCE` again. A clerk decision (`decidedBy: office`) is never changed by re-evaluation; a system approval can only revert to review (event `flag_added`). Duplicates (`DUPLICATE_SUSPECTED`, warn) compare against earlier, non-rejected records by page sha256 or by matched order / printed reference at the same capture moment.
- Office edits and order links fixed in plan 01-10 (`lib/cmr/office-edit.ts`): an edit is a new version (reason `office_edit`, leaf source `office`, confidence 1.0) plus an `office_edit` event listing the edited paths; an edit that changes nothing writes nothing. It re-runs `decideInTx`, so flags are re-derived. **An edit never promotes a record to APPROVED**: if the re-evaluation would approve a record that was not approved before, it stays in review and a clerk approves explicitly. A system approval that stops holding is still reverted. A hand-linked order is a `matched` event `{ by: office, orderId }`, counts as MATCHED but never as an exact printed reference, and survives later edits (unless the printed order reference itself is edited). Editable paths are the FIELD_REGISTRY entries with `editable: true`; goods totals typed over several lines are stored as an override on the first line.
- (Superseded by 24.4) Phone confirmation fixed in plan 01-11 (`lib/cmr/confirm.ts`, `POST /api/internal/captures/{statusToken}/confirm`): once per record (event key `confirmed:<cmrId>`, second call 409 ALREADY_CONFIRMED), only after the pipeline is DONE (409 NOT_READY), never for a record the office already rejected (409 NOT_CONFIRMABLE). Edits are limited to the eleven key fields; an edited leaf becomes `source: user`, confidence 1.0, all other leaves keep their stored value, confidence and source. Tapping Confirm counts as the person's review of the key fields shown (this lifts `LOW_CONFIDENCE` for them without rewriting confidences). A delivery capture needs the box-24 acknowledgement or a POD choice (422 BOX24_ACK_REQUIRED). `data.assertions { podAssertion, box24Acknowledged }` is stored in the version, so it is hashed. The acknowledgement is a statement, not evidence: *It is there* gives `POD_SIGNATURE_DISPUTED`, *Not signed* gives `POD_INCOMPLETE` and does so even when the model detected a signature (the record then never auto-approves), and a ticked acknowledgement alone changes no flag. Confirming re-runs `decideInTx`: a system-approved record stays approved unless the edits break a check (then it reverts with a `flag_added` event).
- (Superseded by 24.4) Phone flow after the upload (plan 01-11): the screen follows the status document (`pipelineState`, `confirmed`, `flags`), polled every 2 s, so a reload lands on the right screen. *Not signed* in the POD hint sends the confirmation at once; *Retake photo* starts a new capture for the same moment and leaves the first record in the office queue (the new one is likely to be flagged `DUPLICATE_SUSPECTED`). The verify QR encodes the read-only `/v/{viewToken}` URL only. The driver status page `/status/{statusToken}` shows receipt, capture time, page count and the decision (with the reject reason and a Scan again link), no order data.
- (Superseded by 24.4) Phone confirm screen: every key field is editable (plan 01-12, amends FR-B-17). Until now only amber rows (below `CONFIRM_THRESHOLD`) had an Edit button, so a wrong value the model was sure about could only be fixed by the office. Now every row has one; high-confidence rows stay calm (check mark, no amber). The server is unchanged: it already accepted edits for all eleven key fields. An edit that writes back the stored value is dropped on the phone, so an untouched field keeps its extracted source and confidence.
- (Superseded by 24.4) One record, shown early (plan 01-12, amends §9.5 and FR-B-09). The upload before the confirm screen is by design (the model needs the image), so a paper capture appears in the back office as soon as the reading is DONE (`NEEDS_REVIEW`, or `APPROVED` by the system when every check holds), while the person at the phone may still be on the confirm screen. A report of "sent twice" was checked: it is **one** `CmrRecord`, idempotent by `captureKey`, with version 1 `extracted` and later version 2 `user_confirmed`. The earlier appearance is not a duplicate. The least invasive fix is a derived marker, **awaiting phone confirmation** (`lib/cmr/awaiting.ts`, no migration, nothing stored): a PAPER record with `pipelineState = DONE`, reviewStatus `NEEDS_REVIEW` or `APPROVED` (not rejected, not decided by the office), no `NOT_A_CMR` flag, no `user_confirmed` version yet and younger than 30 minutes (`PHONE_CONFIRM_GRACE_MS`). The inbox row and the record header show the chip "Awaiting phone confirmation"; the record page adds the sentence that the confirmation arrives as a new version of the same record. It does **not** hold the record out of the default Needs review queue and does not block approve, reject or edit (a clerk acting early is allowed; a later phone confirmation still adds its version, and a rejected record answers 409 NOT_CONFIRMABLE). Not changed, on purpose: the webhooks `cmr.needs_review` and `cmr.approved` still fire when the reading finishes, not when the phone confirms, and a record that satisfies every auto-approval check is approved before the confirmation (the confirmation re-runs the decision and can revert it). Open design question for the team: should auto-approval and the webhook wait for the phone confirmation (or the grace period)?

### 24.4 Phone flow without extraction wait, always human approval (2026-11-03)
**Superseded in part by 24.15 (2026-12-01):** the "always human approved" rule below (FR-B-20, the kernel guard, "approval is a clerk action") no longer holds for records that match their order with at least 80 %; the phone flow, the quality gate and the other bullets stand.

Decided by the user after a walkthrough of the hosted app (quick task 261103-r7w). It supersedes the 24.3 bullets on auto-approval details (plan 01-08), phone confirmation (plan 01-11), the phone confirm screen and the awaiting-phone marker (plan 01-12). Those bullets stay above as history.
- **Driver flow.** Language and name, moment, photos, strict on-device quality gate, Send, then the done screen at once with receipt, verify QR and a *Check status* link. No processing wait, no confirm screen, no box-24 acknowledgement, no order-number input. The upload enqueues the extraction; the driver never sees its result. Offline queue, idempotent `captureKey`, retake, multiple pages and the status page are unchanged. The status document (`GET /api/internal/captures/{statusToken}`) carries receipt, capture time, page count and the decision only.
- **Strict quality gate (FR-B-06).** Retake is primary; keeping a failed photo needs *Send anyway* and then *Yes, keep this photo*; a kept photo is logged (`qualityOverrides`) and raises `QUALITY_OVERRIDE`. The client-side gate can be bypassed by a crafted request, so the office reviews every record anyway. The thresholds are still uncalibrated on real phone photos (Phase 4); this change added no numbers and no OCR library.
- **Signature check is server-side only (FR-B-19).** `POD_INCOMPLETE` (block) comes from the document evidence of the extraction (box-24 signature or stamp, source other than `user`). No phone assertion exists any more.
- **Order id.** Filled in or linked by the back office (order panel; the automatic match from the printed DSV order reference stays a suggestion). The driver never types an order number.
- **Always human approved (FR-B-20) (superseded by 24.15).** Every finished extraction ends in NEEDS_REVIEW. `decideInTx` never approves; only `approveRecord` by an `office_user` does. A guard in `mutate()` (`lib/cmr/service.ts`) throws when any other actor sets `reviewStatus` APPROVED, appends an `approved` event or emits `cmr.approved`.
- **Removed.** The auto-approval path and the env settings `AUTO_APPROVE` and `AUTO_APPROVE_THRESHOLD` (an old value in a `.env` or on Render is ignored; `CONFIRM_THRESHOLD` stays because it drives `LOW_CONFIDENCE`); `holdApproval`; the phone processing, confirm and POD-hint screens (`ProcessingStep`, `ConfirmStep`, `ConfirmFieldRow`, `PodHint`, `PostSendFlow`) and their client helpers; `POST /api/internal/captures/{statusToken}/confirm` (`lib/cmr/confirm.ts`, `confirm-fields.ts`); the awaiting-phone marker (`lib/cmr/awaiting.ts`, inbox chip, record header chip); `keyFields`, `flags`, `match` and `confirmed` in the phone status document.
- **Kept dormant, on purpose.** `data.assertions` in the version schema and the version reason `user_confirmed` with its office label: older versions in the live database contain them and are hashed, so removing them would change how those versions parse. The flag code `POD_SIGNATURE_DISPUTED` and its messages: stored flags of older records must still render and filter (no longer raised). The `system_approval_reverted` path in `decideInTx`: a legacy record approved by the system before 2026-11-03 is reverted to NEEDS_REVIEW (event `flag_added`) on its next re-evaluation.
- **Added.** The strict two-step quality gate; the kernel guard above; a non-binding inbox chip "No flags, ready to check" for review items without any flag (it changes nothing about approval).
- **Open.** The quality thresholds need calibration on real photos (Phase 4). (FR-O-06 is resolved in 24.5.)

### 24.5 Driver confirms a readable and signed document (2026-11-04)
Decided by the user after the hosted walkthrough of 24.4 (quick task 261104-3as). It corrects 24.4, which removed the driver's signed question together with the confirm screen: the driver again states that the CMR is signed, as a recorded claim, and is shown the whole photo first.
- **Preview and loupe (UI superseded by 24.6).** After the quality gate the pages step shows the whole selected photo fitted to the screen width (never cropped) with a rectangular 3x loupe at its bottom right. The loupe follows a focus point moved by touch, drag, mouse or arrow keys (pure crop math in `lib/client/loupe-math.ts`). Thumbnails select the page; reorder, remove with undo and add page are unchanged (max 4).
- **One confirmation (UI superseded by 24.6).** ONE required checkbox, never pre-ticked (the user chose one box over two). Its label covers (a) the photo shows the whole CMR, is sharp, bright enough, readable, and it is the driver's responsibility that the quality is good enough for the proof of delivery to be accepted, and (b) the CMR is signed: delivery, signed and stamped by the receiver (box 24); pickup and terminal arrival, signed by the sender and by the driver (boxes 22 and 23). Send is disabled with the visible hint "Tick the box to send". The tick belongs to the exact pages on screen and resets whenever pages are added, removed, reordered or restored (`lib/client/attestation.ts`).
- **Recorded.** `attestation {qualityOk, signed, moment, at, actorName}` in `CmrRecord.meta`, and `{qualityOk, signed, moment, at}` WITHOUT `actorName` in the hash-chained `captured` event payload (changed 2026-11-09, 24.10: a name in the chain could never be erased; records captured earlier still carry it there, the office page reads the name from `meta`); no migration. The API requires it (FR-B-09, 400 `VALIDATION_ERROR` otherwise). The office record page shows a "Driver confirmed" block; records without one (older paper records) show "No driver confirmation recorded".
- **Responsibility.** The driver is responsible for handing in a readable, complete and signed document, not for what the extraction reads from it. The system checks the content against the order; a clerk checks and approves every record that the automatic rule does not approve (24.4, amended by 24.15).
- **A claim, not evidence.** The attestation never feeds `lib/validation/evaluate.ts`. `POD_INCOMPLETE` still comes only from the box-24 extraction and still blocks approval. When the driver attested "signed" but no receiver signature or stamp was detected, the record page says so plainly ("The driver confirmed it is signed, but no receiver signature or stamp was detected in box 24").
- **Older queue entries.** A capture queued by the previous app version has no attestation. It is never sent and never silently lost: it is shown as not sent with *Take photos again* and *Discard*.
- **KPI.** FR-O-06 has no "% auto-approved" any more: records today, median minutes from capture to approval, open reviews by flag. The 24.4 dormant items (`assertions` schema, `POD_SIGNATURE_DISPUTED`, `user_confirmed`, `CONFIRM_THRESHOLD`) are unchanged.

### 24.6 Phone flow as click-through screens (2026-11-04)
Decided by the user after testing 24.5 on a real phone (quick task 261104-4x3): blur and darkness checks work, but the driver had to scroll to reach the confirmation and could get lost among the page controls. The pages step is split into two screens and every driver screen fits the viewport. The server contract, the recording and the office display of 24.5 are unchanged.
- **Screen A, photo check (per photo).** Shown right after a photo passed, or was deliberately kept through, the unchanged automatic quality gate. It shows the whole photo (object-contain, never cropped), a fixed 3x magnifier at the photo's bottom right showing the photo centre, four short requirement bullets (whole CMR with all four edges, sharp text, bright with no dark areas, glare or shadows, nothing covered), one short responsibility sentence (the photo must be readable for the office; the office checks the content) and ONE checkbox per photo, never pre-ticked. *Next* is disabled with the visible hint "Tick the box to continue" until ticked; *Retake photo* drops the photo and opens the camera. A kept photo carries its quality warning on this screen and on Screen B.
- **Screen B, pages and signature.** Thumbnails (max 4), reorder (Earlier / Later) and Remove act on the selected thumbnail in one row, with an inline 6 second undo that never covers the action bar. *Add another page* opens the camera and leads through the gate and Screen A again. ONE signature checkbox, never pre-ticked: delivery, "signed and stamped by the receiver (box 24)"; pickup and terminal arrival, "signed by the sender and by me as driver (boxes 22 and 23)". *Send CMR (n pages)* is disabled with the visible hint "Tick the signature box to send". The signature tick belongs to the exact pages on screen and resets on add, remove, reorder and undo-restore.
- **Why the magnifier is fixed (superseded by 24.7: the photo is now zoomable and movable again).** A movable focus (drag, touch, arrow keys) confused drivers. The magnifier now shows the photo centre and does not react to touches, clicks or keys; there is no focus marker and no full-screen zoom on the phone (it would break the no-scroll budget). The pure crop math stays in `lib/client/loupe-math.ts` (`fixedLoupe`). The office viewers (PanZoomImage, ZoomViewer) are unchanged.
- **No scrolling, thumb stays put.** Every driver screen (language and name, moment, empty/photo check, pages and signature, receipt, upload status) is a 100dvh column: a flexible body and a bottom action bar with the primary button always LAST, so its bottom edge is the same on every screen (`components/field/FieldScreen.tsx`). Secondary actions sit directly above it. On Screen A the photo takes the remaining height (compact text, not a smaller photo; at least about a third of the viewport). Tested at 360x640, 390x844 and the Pixel 7 size: no vertical scroll on any screen and the primary button's bottom edge within 2 px across six screens.
- **Attestation.** `qualityOk` is true only when every page was confirmed on Screen A (each page keeps its own confirmation time; a retaken photo needs a new tick); `signed` comes from the Screen B tick; `at` is the time of the signature tick. The multipart field and its recording are as in 24.5.
- Open: the magnifier at the bottom right can cover box 24 on the full photo; real-device check on old Android and iOS Safari 16 (dvh, safe-area padding, camera return) is still to do.

### 24.7 Zoomable photo, breadcrumbs, way back (2026-11-04)

Decided by the user after testing 24.6 on a real phone (the flow had no scrolling, so a zoomable photo no longer conflicts with page scrolling). Server contract, recording and the office display are unchanged.

- **Zoomable photo.** The fixed magnifier is dropped. The photo on Screen A and the selected page on Screen B use the same pan/zoom viewer as the office (pinch, drag, double tap, and +, - and reset buttons in the top right corner of the photo). The whole photo is shown at fit; the page itself never scrolls.
- **Larger preview on Screen B.** The selected page takes all the height that is left (about 236 px at 360x640 and 440 px at 390x844 in the e2e measurements), with thumbnails below it and a label "Page n of m" on the photo.
- **Breadcrumbs instead of "Step n of 4".** The header shows Name > Type > Photo > Send. Finished steps are buttons back to them (the photos taken so far are kept); while a photo is being checked, Send leads back to the pages and drops the unconfirmed photo. The language button shrinks to its icon.
- **Retake and remove on the pages screen.** Earlier, Later, Retake and Remove act on the selected page. Retake takes a new photo that goes through the quality gate and the photo check and then replaces that page; the signature tick is cleared because the pages changed.
- **Less blank space.** The language buttons, the moment cards and the empty screen fill the height instead of leaving a gap in the middle.


### 24.8 Driver contact after Send (2026-11-04)

Decided by the user: once a driver has closed the app the office cannot reach him when a document has a problem (a photo that cannot be read, a missing signature). The driver therefore gives ONE contact, a mobile number or an email address, once. The capture contract, the attestation, the approval logic and the hash chain are unchanged.

- **Flow.** The receipt appears at once, as before. If the phone has no saved contact, a full-height sheet opens over the receipt. It explains in three short sentences why the office asks (so you can fix a problem fast and get paid sooner), which option is better (the one you check more often; a phone number is usually fastest on the road) and who sees it (only the office, only for document problems, deleted after a while). Two options: Mobile number or Email, at least 48 px high. The value is typed twice; Confirm stays disabled until both entries match and are valid, and a visible message says why (the entries differ, a phone number without country code, an invalid number or address). A valid phone number is shown back in international format ("Will be saved as +49 170 1234567"). "Not now" closes the sheet for this receipt only; it comes back on the next receipt.
- **Stored once, kept.** The confirmed value is saved on the phone (localStorage, key `cmrflow.contact`) and sent once to `POST /api/internal/driver-contact` (JSON, zod validated, rate limited to 10 requests per 10 minutes per IP and device). The endpoint authenticates like the other field endpoints: the `statusToken` of a capture plus the device id that made that capture; an unknown token and a foreign device give the same 404. A later receipt never asks again, also after a reload; it silently sends the saved contact again, which covers a database reset and a failed first send and refreshes the retention clock. If sending fails (offline, 5xx, 429) the contact stays on the phone and is retried when the page opens, when the signal returns (`online`), when the app comes to the front and on every later receipt.
- **Changeable.** The header menu (language, name and contact) shows the saved contact and "Change contact", which opens the same form pre-filled with the type-twice confirmation. Saving replaces the contact on the phone and on the server.
- **Phone numbers.** Normalised to E.164 with `libphonenumber-js` (min build, no network): a leading `00` becomes `+`, a number without country code is refused with a hint. Emails are trimmed and lowercased with a simple syntax check. There is no SMS or email verification.
- **Office.** The record page shows a "Driver contact" block next to "Driver confirmed": a phone number with Call (`tel:`) and WhatsApp (`https://wa.me/<digits>`) links, an email with a mailto link, or "No contact given by the driver" for a phone that gave none and for records without a field device. The note "Typed by the driver, not verified" is shown. Only logged-in office users see it. The record is linked to the contact through the device id of its `captured` event actor (record, actor profile, device id, contact), so a changed contact is shown on all earlier records of that phone.
- **Storage and retention.** Table `DriverContact` (device id unique, channel `PHONE` or `EMAIL`, value, `createdAt`, `updatedAt`, `lastUsedAt`), a mutable table outside the immutability triggers. A daily pg-boss job (`contact-purge`, 03:17) deletes contacts that were neither updated nor used for `CONTACT_RETENTION_DAYS` (default 90); a new capture from the same device refreshes `lastUsedAt`. The demo reset truncates the table.
- **Never stored with it.** The contact is not written to the audit log, a version, a webhook payload, the status document, the public API or the CSV export; a hash chain cannot erase personal data (for the same reason the typed driver name is kept out of the hashed `captured` payload since 24.10, see 24.5). The loader `lib/office/driver-contact.ts` and the table accessor are imported only from office code, the endpoint, the capture route (to refresh `lastUsedAt`), the purge job and the demo reset; an integration test greps the source for that. Future API or CSV work must not join this table.
- **Honest limits.** The contact is a statement of the driver, not verified; verification by a one-time code (SMS or email) is a later upgrade that needs a provider. iOS Safari can delete site data after 7 days without use, and the driver is then asked again; a new phone, a cleared browser or another browser has a new device id and the question comes again. The rate limiter is in process memory (one Render instance) and guards this endpoint and the capture upload (24.10); the other field endpoints have no limiter yet. An inbox chip for "no contact" is not built.

### 24.9 An approval is reopened when its data changes (2026-11-09)
Decided by the user after the Phase 1 code review (finding CR-02). Until now a clerk decision was sticky against every re-evaluation: an approved record could get new field values or another order and stay APPROVED, with no event and no new webhook, so the earlier `cmr.approved` (which triggers invoicing and subcontractor payment) described data that no longer existed, and an edit could add a blocking flag to an approved record. This amends FR-B-20 and the "sticky" wording in 24.3 and 24.4.
- **Rule (`decideInTx`, `lib/cmr/decide.ts`).** For a record that is APPROVED by the office, re-evaluation (an office edit, an order link) returns it to NEEDS_REVIEW (`decidedBy` and `decidedAt` cleared) when (a) any stored field value changed, (b) the order link or the match status changed, or (c) the result has a blocking flag (no approved record may carry one, the rule `approveRecord` enforces at click time). Nothing is approved again automatically.
- **Audit and webhook.** The same mutation appends the event `reopened` (actor: whoever made the change; payload `reasons` from `data_changed`, `order_changed`, `blocking_flag`, `blockingCodes`, `previousDecision`, `previousDecidedAt`, `trigger`) and emits `cmr.needs_review`, all inside the one `mutate()` transaction, so the hash chain and the outbox stay consistent. The earlier `cmr.approved` is not retracted; the later `cmr.needs_review` supersedes it, and approving again emits exactly one new `approved` event and one new `cmr.approved`. Consumers should treat the latest decision webhook of a record as current. The kernel guard (only an `office_user` may approve, 24.4) is unchanged.
- **What stays sticky.** A clerk REJECT (a corrected record stays rejected until a clerk approves it explicitly, which is allowed from REJECTED). An approval is also kept when the re-evaluation changes no value, order or blocking state: a flag refresh, a confidence or source change with the same value, an edit that writes back the same value (no version, no event), a link to the already linked order.
- **UI.** No text changes: the status badge shows NEEDS_REVIEW again and the audit tab and the public history list the event ("Approval withdrawn, back in review" / "Freigabe zurückgenommen, wieder in Prüfung").
- **Not changed.** Extraction never runs on an approved record (the pipeline only acts on PROCESSING), so a retry cannot reopen one.

### 24.10 Hardening after the Phase 1 code review (2026-11-09)
Decided with the user after the review warnings WR-01 to WR-08. No requirement changes; these bullets record the behaviour so the next reader does not have to reverse-engineer it.
- **Client address (WR-02).** One helper, `lib/api/client-ip.ts`, replaces the two earlier ones. Each trusted proxy appends the address it saw to the END of `x-forwarded-for`, so the leftmost entries are client-chosen. With `TRUSTED_PROXY_HOPS` = N (default 1, as on Render) the client address is the Nth entry from the right; 0 ignores the header. A request without the header did not pass the trusted proxy (local dev, tests): it gets no IP bucket and no shared `unknown` bucket. The login throttle then uses only a per-username limit, and the driver-contact limiter uses the status token. The login throttle limits 5 attempts per 10 minutes per address and 10 per username (case-insensitive), and counts an attempt when it starts (before scrypt), so parallel requests cannot all pass. A successful login clears both counters. The contact limiter key is the IP only; the client-chosen device id is no longer part of it. Known limit: the counters are in process memory (one Render instance), and a stranger can lock one username for ten minutes with ten wrong tries.
- **Capture upload order of work (WR-01).** `POST /api/internal/captures` now does the cheap checks before it reads the body: rate limit (30 uploads per minute per client IP, 429 `RATE_LIMITED` with `Retry-After`; none without a trusted address), `Content-Length` present and within the cap (411, 413), then the capture link from the new header `x-capture-token` (missing 400 `VALIDATION_ERROR`, unknown or expired 404 `CAPTURE_LINK_INVALID`). Only after that is the body read (still with the streamed byte cap) and parsed. The form field `captureToken` is optional; when sent it must equal the header (400 otherwise). The phone client sends both. All other error codes and the idempotent `captureKey` replay are unchanged. Not changed: `GET /api/internal/capture-links/{token}` and the status poll have no limiter (they read one small row).
- **Sweeper attempt cap (WR-03).** The sweeper (every minute, records PROCESSING for more than 2 minutes) counts its re-enqueues per record in the mutable `CmrRecord.meta` (`sweeps`, `lastSweepAt`; no migration, not part of any hash). After `EXTRACT_MAX_SWEEPS` re-enqueues (default 3; 0 means never) a record that is still PROCESSING is not sent again: it gets the normal extraction-failed outcome through the kernel (`flag_added` EXTRACTION_FAILED with a reason, NEEDS_REVIEW, `cmr.needs_review` webhook), so the model is called at most 1 + N times plus the queue's own retry per attempt. A record is skipped while its last sweep is younger than the 2 minute window, so a re-enqueued job that is still running is not counted twice.
- **Driver name out of the hash chain (WR-04).** New captures write `attestation` into the hashed `captured` payload without `actorName`; the typed name stays only in the mutable `CmrRecord.meta.attestation` (and in `ActorProfile.label`), where a redaction can remove it. Client file names were never part of the payload: they are only in `meta.fileNames`, which the pipeline needs to label pages. Hashing, the chain verifier and older records are untouched; nothing reads the name from a payload.
- **Error logging (WR-05).** `errorResponse` no longer logs the raw error for an unknown failure: Prisma and Postgres errors carry the failing call with its arguments (a forced upsert failure was shown to put the contact value into the log line). `summarizeError` (`lib/log.ts`) logs the error name, its code, the first message line with quoted strings, e-mail addresses, long numbers and long tokens removed, and up to five stack frames. The pino redact list also covers `value`, `contact`, `deviceId`, `statusToken` and `captureToken` fields. Other call sites that log a caught error (health, inbox, pg-boss, sweeper start) still pass the raw error; none of them handles personal data.
- **pg-boss only when a job is enqueued (WR-06).** `mutate()` and `createCmr()` no longer start or wait for pg-boss before their transaction. `mutate()` resolves it inside the transaction only when the plan has `jobs`; approve, reject, edit and order link (no jobs; webhooks use the outbox table) therefore work while pg-boss cannot start. `createCmr()` resolves it after the idempotent replay check, so a replayed capture also needs no pg-boss; a new capture still needs it and, if it cannot start, rolls back and stores nothing. In a cold start the boot can now run while the transaction is open (bounded by its 20 s timeout); in production `instrumentation.ts` has started pg-boss long before.
- **Exact reference lookup (WR-07).** The candidate query for a printed order reference (`lib/cmr/decide.ts`) compares `regexp_replace(upper("dsvOrderId"), '[^A-Z0-9]+', '', 'g')` with `compact(printed)`, the same normalisation `matchOrder` applies, so `DSV-RD-2026-100001`, `DSV RD 2026 100001` and `dsvrd2026100001` find the same order at any pickup date, not only inside the +-10 day window. No index (the order table holds a handful of rows in the prototype); a real order table would need an index on that expression or a stored compact column.
- **Session secret fallback (WR-08).** The public development secret in `lib/auth/session.ts` is used only when `SESSION_SECRET` is unset AND the raw `process.env.NODE_ENV` is exactly `development` (next dev) or `test` (vitest). For any other value, including an unset `NODE_ENV` (the env schema would default that to development, which must not unlock it), a typo or `staging`, signing throws and verifying rejects every token, so a forged `{role: 'admin'}` token signed with the repo secret is useless. Production still needs 32+ characters. Playwright runs `next start` (production) with its own test secret; the seed and the scripts never sign sessions. Set `SESSION_SECRET` whenever `next dev` is reachable from outside (tunnel for phone testing).


### 24.11 Phase 2 decisions (2026-11-10)
Decided with the user while planning Phase 2 (route checker, office completeness, external API). These bullets record the behaviour so the borders-API question and the `cmr.flagged` definition are not asked again.
- **Countries crossed (D-02).** They come from Natural Earth polygons plus Turf point-in-polygon; OpenRouteService is only the geometry source. The ORS `countryinfo` extra and HERE `spans=countryCode` were weighed and rejected: the polygon method is deterministic, works offline from a stored route, and the output format for `driving-hgv` is unverified. No LLM is involved in the route checker.
- **When the route check runs (D-05, D-06, D-19, D-23).** It runs when a record is linked to an order and on demand (Re-run); an unmatched record uses the extracted places. A transit override is an audit event `route_override` plus the stored result, no CmrVersion, and does not reopen an approved record. The trigger stays link and Re-run only; the delivery mechanism is a short pg-boss job on the `route` queue (the extract job only enqueues, the ORS calls run in the route job). This amends D-05.
- **Provider order (D-04, D-21).** Live ORS, then a recorded fixture, then `countries_only`. Fixtures are recorded by `scripts/record-routes.ts` and need a real key; there is no synthetic mode.
- **Capture QR codes (D-15, D-20).** Clerks and admins can view and print the capture QR page; only admins create and revoke links. A capture link is one reusable link per location.
- **`cmr.flagged` (D-22).** It fires when a re-evaluation after the first reading (office edit or order link) adds a warn or block flag code, except in the mutation that reopens an approval (`cmr.needs_review` covers that). The first extraction and a failed extraction send only `cmr.needs_review`.
- **API surface (D-11, D-22).** `POST /cmrs` and `GET /cmrs/{id}/pdf` answer 501 `NOT_IMPLEMENTED` until Phase 4 (Module A, phases swapped 2026-11-17, see 24.13). `GET /cmrs` is an `(updatedAt asc, id asc)` changes feed with an opaque cursor. The event ids `cmr.issued` and `cmr.delivered` are reserved.
- **API decisions (D-13).** API approve and reject apply the same kernel rules as a clerk; the actor is the API key name with kind `api_client`.

### 24.12 Arrival at a terminal: an individual QR code per truck visit (2026-11-10)
Replaces "one reusable QR code per location" as the main driver path. The reusable capture link (`/capture-links`, `/s/<token>`) still works and is unchanged; it is no longer the path the demo and the documentation lead with.
- **Real-world process.** A truck arrives at the gate of a DSV terminal and learns which terminal and gate to go to from the gate system (DSV's yard software, called Cargo Clicks in the interview). There the order number is already tied to the CMR. CMR Flow adds one step: the driver scans an individual QR code of that visit, sees where to go, and after the CMR is signed (by the consignee, box 24) takes a picture of it with one tap. No workflow choice, no login, no install.
- **Model.** `Arrival(token, dsvOrderId, terminal, gate?, createdBy, expiresAt?, revokedAt?, createdAt)`; `CmrRecord.arrivalToken` (plain text, indexed, no foreign key, like `captureLinkToken`). The token is a 32-byte capability like the capture link token. Like `CaptureLink` an arrival is written directly, not through the `mutate()` kernel: it is not CMR domain state and has no audit chain; `createdBy` records `office:<username>` or `api:<key name>`. Revoke sets `revokedAt` once and never deletes.
- **Creation paths.** Back office page `/arrivals` (admin and clerk: order number, terminal, optional gate; opens a printable A4 sheet with terminal and gate in big type, one QR code and the scan line in four languages; list with state, picture count and revoke). API `POST /api/v1/arrivals` (Bearer key, zod body `{dsvOrderId, terminal, gate?, expiresAt?}`, returns `token`, `url`, `qrPngDataUrl`, `orderKnown`). That endpoint is the integration point for the gate software; there is no connection to any real gate system API.
- **Driver page `/a/<token>`.** A thin client shell (the HTML does not depend on the token; there is no service worker). It looks the arrival up through `GET /api/internal/arrivals/{token}` and shows the terminal, the gate, the order and one 64 px button "Take a picture". The button clicks a hidden camera file input inside the tap handler, so the camera opens at once; the photo then enters the normal capture flow (photo check, pages and signature tick, send, receipt) with the name step only on the first visit on a phone and without the workflow step. Unknown, revoked and expired tokens answer the same 404 and show a friendly message. With no signal the page cannot show the place, says so, and still lets the driver take the picture (the upload decides about the code).
- **Capture credential.** `x-capture-token` may now be a capture link token or an arrival token (`resolveCaptureCredential`). The record stores `arrivalToken`, `meta.arrival = {dsvOrderId, terminal, gate}` (never the token) and `meta.orderHint = dsvOrderId`; the order hint sent by the phone is ignored for an arrival. The capture moment is the signed delivery document (`DELIVERY_POD`): the document is signed on arrival at the receiving terminal, and this is the proof of delivery that triggers invoicing. A terminal that only forwards the goods is not modelled.
- **Order pre-link.** In the decision step an arrival's order is looked up like a printed reference. What the document says comes first: a MATCHED result stays. Only when the document alone is SUGGESTED or UNMATCHED the arrival's order is used (`applyArrivalHint`, pure): status MATCHED, score 1, `exactRef: false`, so the order comparison still runs and flags mismatches, the route check is queued, and a clerk still approves every record (SPEC 24.4). If the order number is unknown to CMR Flow (`orderKnown: false`) nothing is linked and the record shows `ORDER_UNMATCHED` as before. A conflict between the arrival's order and a different order printed on the document is not flagged separately in this prototype.
- **Status page.** A record that came through an arrival sends the driver back to `/a/<token>` for "take new photos" (a capture link record still goes to `/s/<token>`).
- **Not done.** No real Cargo Clicks integration; the QR code is created by the office or by that system through the API. No bulk creation, no expiry field in the office form (the API accepts `expiresAt`), no per-arrival capture limit (several pictures per visit are accepted).


### 24.13 Pitch scope: Phases 3 and 4 swapped (2026-11-17)
Module A (create) is not part of the pitch. The roadmap order changed: Phase 3 is now live extraction, hardening and the demo (Module B scope), Phase 4 is Module A. There is no technical dependency between them; Module A reuses the kernel, route checker and API built in Phases 1 and 2.
- **Moved to Phase 4 with Module A.** The offline app shell for `/c/*` (NFR-03), Playwright scenarios 3 (Module A full flow) and 4 (route banner on the driver link) of section 20 (NFR-09), and step 4 of the demo script in section 21. The route checker itself stays in the back office (Route tab) and the API (`POST /api/v1/route-check`) and is demonstrable without Module A.
- **Pitch demo.** Section 21 steps 1 to 3, 5 and 6 (problem, scan the POD, scan a POD with reservations, API plus verify and tamper, KPIs). The back office Orders page, arrivals and capture QR codes from Phase 2 stay in scope; the create-CMR action (FR-O-04) waits for Module A.
- **Honesty.** While Module A is not built the pitch must say so; nothing in the UI, API docs or demo may suggest that digital CMR creation exists. `POST /cmrs` keeps answering 501 `NOT_IMPLEMENTED`.

### 24.14 Phase 3 decisions (2026-11-17)
Decided with the user while planning Phase 3 (live extraction, hardening and demo, Module B scope). Dates: first test run 2026-12-02, final presentation 2026-12-09. Decision ids refer to `.planning/phases/03-live-extraction-hardening-and-demo/03-CONTEXT.md`.
- **Live model (D-01 to D-08).** No Anthropic or Claude model is used (user decision, a university prototype). The extraction model is a **free non-Anthropic OpenRouter vision model**, chosen through `EXTRACTION_MODEL` by the committed eval in `docs/EVAL.md` (three candidates compared, no `openrouter/free` router, no `~latest` alias). Locked model: `<filled in by plan 03-12 from the line starting "Locked setting:" in docs/EVAL.md>`. The hard gate is on safety fields only: no false box 24 signature on the negatives and unsigned documents, and the DSV order reference right on the typed fixtures; every other field is reported honestly (typed against handwritten) with no open-ended prompt tuning. The account stays at zero credit, so the free cap (about 50 requests per UTC day for the whole account, about 20 per minute) spreads the eval over several days. Free endpoints may log prompts, therefore only invented fixtures and printed invented CMRs are ever sent (`docs/PRIVACY.md`). NFR-01 (median under 30 s, p95 under 60 s) stays as the target and is measured and reported; a free model that misses it is reported as missing it, the target is not changed.
- **Replay mode and fallback (D-07, D-17).** `EXTRACTION_MODE=replay` is a third `ExtractionClient` next to mock and live. It replays the recorded raw responses of the real model for the demo fixtures through the normal parser and pipeline, marks every answer as replay (provider `replay:<recorded provider>`, `replay: true` in the event and projection), resolves a recording by explicit scenario, file name stem, exact sha256 and then a 64-bit perceptual hash, and fails visibly on a miss: values are never invented. Recordings are written by the eval run itself (`--record`) under `fixtures/recordings/<model directory>/`, so no request is spent twice. `EXTRACTION_FALLBACK=replay` wraps the live client: after a transport error it tries the recording for the same image. A camera photo of a printed page cannot be matched to a recording; the real in-pitch fallback is the pre-processed inbox records. The env switch to mock stays as the last resort. The four stages are listed in `docs/DEMO.md`.
- **Translations (D-09, D-10, amends NFR-05).** NL and PL cover the driver-facing screens only (capture flow, arrival page, status page, verify page, QR sheet). The office stays EN and DE; EN and DE are complete everywhere. NL and PL are machine-translated by Claude with no human check; the claim of a human spot check is dropped from NFR-05 and from 24.3, and the pitch and docs say so.
- **Accessibility and Lighthouse (D-11, D-12).** Every driver screen is checked by axe-core (WCAG A and AA) in Playwright plus assertions of 48 px targets, an 18 px base font and a 16 px floor for any text. **Lighthouse mobile on the deployed URL is reported, not a hard gate** (amends the 80 target of NFR-01 for the pitch): Render Free cold starts and CPU make the score uncertain.
- **Security headers and limits (NFR-06).** A static CSP (`default-src 'self'`, inline script and style allowed because a nonce would force dynamic rendering, `frame-ancestors 'none'`, `object-src 'none'`, `upgrade-insecure-requests` only over https), nosniff, a restrictive Permissions-Policy (geolocation off) and HSTS in production over https are set on every response by `lib/security/headers.ts`. The residual risk of `'unsafe-inline'` is accepted and written in `docs/PRIVACY.md`. The public GET lookups are rate limited per client IP in three buckets per minute (token lookups 120, status polls 300, file downloads 60; `429 RATE_LIMITED` with `Retry-After`).
- **Link expiry defaults.** No link lives forever by default: an arrival expires after 7 days (`ARRIVAL_LINK_DAYS`), a capture link after 90 days (`CAPTURE_LINK_DAYS`), both between 1 and 365 days and revocable earlier. This **replaces "no expiry field" and "valid until revoked" in 24.12** for arrivals: the default is applied when no expiry is given, and the API still accepts `expiresAt`. The seeded Demo dock link is renewed on every seed.
- **Service worker scope (NFR-03).** The worker (Serwist, pinned 9.5.13, `sw/sw.ts`) has no default cache list and no precache. `/api/` is NetworkOnly; static assets are cache-first; navigations to `/s/<token>` and `/a/<token>` are network-first with a 3 s timeout and fall back to **one token-free cached shell per prefix** (`/s/_shell`, `/a/_shell`, one entry per prefix, one day). The page reads its token from the browser location, never from the cached payload, so a shell cached for one token serves any other. Status pages, verify pages and API responses are never cached. The worker is registered in the field layout only, is off outside production and is served from `/serwist/sw.js` with `Service-Worker-Allowed: /`. The `/c/*` shell belongs to Phase 4. Accepted residual: the cached shell body may contain the token of the first visit on that device (`docs/PRIVACY.md`).
- **Admin demo reset (D-16).** `POST /api/internal/office/demo-reset` (admin session, CSRF origin check, body `confirm` exactly `RESET`, 404 unless `ALLOW_DEMO_RESET=true`, 409 while a reset runs, response `{ok, seeded[], missing[], orders}`) and the office page `/admin/demo` behind the admin-only sidebar entry "Demo reset" (shown only while the flag is on). It deletes captured records, history, files, share links, actor profiles, driver contacts, webhook deliveries and queued jobs, **including all audit history, by design**; it keeps orders, capture links, arrivals, office users, API keys, webhook subscriptions and the geo and route caches; it re-runs the seed and creates pre-processed records from recorded model output through the replay client, landing in Needs review and never approved. `pnpm db:reset-demo` stays as the CLI and leaves the inbox empty. The flag is `true` on the hosted pitch instance, needs a strong admin password and is set back to `false` after 2026-12-09 (`docs/DEPLOY.md`).
- **Hosting (D-13b, D-14).** Render Free plus keep-alive stays. The free Postgres created 2026-11-03 expires 2026-12-03 and is recreated on the evening of 2026-12-02 at the latest (runbook in `docs/DEPLOY.md`; the service was created through the Render connector, so `DATABASE_URL` is set by hand). QR sheets are reprinted after a recreate.
- **Pitch script (D-15).** The demo opens with the arrival QR code; section 21 is rewritten accordingly and the script lives in `docs/DEMO.md`. Module A is not built and the pitch says so.

### 24.15 Automatic approval at a match of at least 0.80 (2026-12-01)
Decided by the user: "it's wrong to assume it will take 1 min per CMR with Module B. It should take way less. I want to change the way it works: it should match the extracted data from the CMR with the data from the DSV order (warehouse/order system). Human intervention should only happen when the match is less than 80 % sure." This **supersedes the "always human approved" bullets of 24.4** (the rule and its kernel guard), the "a clerk approves every record" sentences of 24.5, 24.12 and `docs/API.md`, and FR-B-20 for the cases below. Everything else in 24.4 (phone flow, quality gate, status document) stands.

- **The rule.** At the first reading of a record (reason `extracted`, record PROCESSING) the system approves it when ALL of these hold: (1) the document is matched to exactly one DSV order (`matchStatus` MATCHED, an order id set); (2) the **match confidence is at least `AUTO_APPROVE_MIN_MATCH` (default 0.80)**; (3) no hard-stop flag is set. Otherwise the record goes to NEEDS_REVIEW exactly as before. Pure function `decideAutoApproval` in `lib/validation/auto-approve.ts`; the threshold is passed in (it is read from env in `decideInTx` and in the kernel guard only).
- **Match confidence** is the existing order matching result (FR-B-14), not a new number: 1.0 for an exact printed DSV order reference, otherwise the weighted field agreement between the extracted data and the order (consignee name 0.4, delivery place 0.2, plates 0.2, sender 0.1, packages and weight 0.1; MATCHED already needs a gap of 0.15 to the runner-up). A suggestion (SUGGESTED, 0.5 to 0.8), no match, or no order gives confidence 0. Only a link the document itself produced counts: an order picked by a clerk or pre-linked by an arrival QR code (24.12) never approves automatically (a person or the gate named the order, the document did not prove it). An office edit or a manual order link never approves either: a person touched the record, a person approves it. Scores are rounded to three digits and compared with a tolerance of 1e-9.
- **Hard stops** (they send the record to a clerk whatever the match): the four `block` flags `POD_INCOMPLETE` (no receiver signature or stamp in box 24 on a delivery), `ORDER_UNMATCHED`, `EXTRACTION_FAILED`, `NOT_A_CMR`, plus the three `warn` flags `DATA_MISMATCH` (an extracted value contradicts the order), `DUPLICATE_SUSPECTED` and `RESERVATIONS_DELIVERY` (reservations noted by the receiver). These do NOT stop it: `LOW_CONFIDENCE`, `EXTRACTION_PARTIAL`, `RESERVATIONS_LOADING`, `QUALITY_OVERRIDE`, `ORDER_SUGGESTED` (cannot occur together with a MATCHED order) and the retired `POD_SIGNATURE_DISPUTED`. The list is `AUTO_APPROVE_HARD_STOPS`, derived from `FLAG_SEVERITY` plus the three extra codes, so a new `block` flag stops automatic approval without a code change.
- **Switch.** Env `AUTO_APPROVE_MIN_MATCH` (default `0.8`, listed in `.env.example` and `render.yaml`). A value above 1 (for example `2`) switches automatic approval off, so a clerk approves every record (demo switch). A negative or non-numeric value is rejected at boot. The retired settings `AUTO_APPROVE` and `AUTO_APPROVE_THRESHOLD` stay ignored.
- **What is written.** One transaction (the extraction `mutate()`): the version, the events `extracted`, `matched`, then `approved` (actor kind `system`, payload `by: "system"`, `rule: "match_confidence"`, `matchScore`, `threshold`, `exactRef`, `orderId`, `flagCodes`, hash-chained like every event), the projection (`reviewStatus` APPROVED, `decidedBy` system, `decidedAt`), the webhook `cmr.approved` (with `decidedBy: "system"` and `matchScore`; no `cmr.needs_review` is sent because the record never waited), and `Order.podStatus` recomputed in the same transaction (a delivery proof approved without blocking flags makes it APPROVED, so invoicing and subcontractor payment can follow without a clerk).
- **Kernel guard (replaces the 24.4 guard).** `mutate()` still refuses an approval (projection APPROVED, an `approved` event or `cmr.approved`) by any actor other than an office user or an API client, **except** a plan that carries an `autoApproval` claim which `autoApprovalViolation` (`lib/cmr/auto-approve-guard.ts`) accepts: the actor is the system, the record is PROCESSING, the claimed threshold equals the configured one, exactly one `approved` event recorded as the system, the projection sets APPROVED with `decidedBy` system, and the rule, re-run on the projection's own match and flag codes, approves. The claim is only built by `decideInTx`. Field users can never approve. `tests/integration/approval-guard.test.ts` proves every refusal and the one allowed path.
- **Reopening (SPEC 24.9 extends to system approvals).** A later office edit that changes a stored value, a changed order link or match, or a hard-stop flag on a system-approved record reopens it to NEEDS_REVIEW (event `reopened` with `previousDecidedBy: "system"`, webhook `cmr.needs_review`); a clerk approves again (`decidedBy` office). A re-evaluation that changes nothing that matters leaves it approved. The dormant `system_approval_reverted` path now only handles an APPROVED record without a decider.
- **Back office.** The record page and the inbox show an "Approved automatically, match NN %" chip, the record page a one-line explanation and the decision row; the KPI header adds "Approved automatically today". EN and DE.
- **API and webhooks.** `cmr.approved` can now carry `decidedBy: "system"`. Consumers that must tell a clerk from the system read `decidedBy`; the order's `podStatus` APPROVED therefore means "approved by a clerk or by the automatic rule", not "a human approved it" (`docs/API.md` updated).
- **Honest limits.** The match score says that the document agrees with the DSV order, not that the extraction read every other field correctly (a misread that still agrees with the order, such as a wrong box-24 time, is not caught); `LOW_CONFIDENCE` and `EXTRACTION_PARTIAL` do not stop an approval (open for the team: whether they should). The threshold 0.80 is the user's decision and is not calibrated on real documents. A scanned paper CMR stays a "verified digital copy"; automatic approval is a decision of the system, not a legal act and not a legally equivalent eCMR.
- **Demo.** The demo reset seeds its records through the same decision step, so a clean record lands APPROVED by the system and the others in Needs review; `AUTO_APPROVE_MIN_MATCH=2` on the instance shows the all-clerk flow.

### 24.16 Pitch delivery: a real shipper, a forced mock, rate limits (2026-12-02)

User decisions for the pitch of 2026-12-09 (dry run 2026-12-03). Amends principle 7 and SPEC section 19 for one order, and adds two operating switches. Nothing here changes the product rules.

- **Pitch order (exception to principle 7).** Order `DSV-RD-2026-100011` is seeded next to the ten SPEC 19 orders (file `prisma/seed-data/pitch-orders.ts`, so the SPEC 19 set and its tests stay at ten). Shipper: A.I.R. Distillations, Adolf Greinerstraat 12, 2660 Antwerpen, BE (public address from its own website). Carrier: Moritz GmbH & Co. KG (invented street in Munich); driver Moritz Klement is printed in box 23. Consignee: an invented Bosnian restaurant in Sarajevo. Goods: 10 crates of non-alcoholic drinks, 150 kg. The consignee, street of the carrier, plates and goods are invented. The names are committed on purpose (user decision) and never sent to a model.
- **Forced mock scenario.** `MOCK_FORCE_SCENARIO=<stem>` (mock mode only, ignored in live and replay) makes every upload return `fixtures/pitch/<stem>.expected.json`, whatever the image shows, so a room full of phones produces the prepared record and no model is called. The pitch fixture is `pitch-air-distillations`. A stem without a fixture fails the extraction visibly (no silent fallback to `generic`). The record carries the provider `mock` as always; the demo must say that extraction is mocked.
- **Matching and decision unchanged.** The mock prints the order reference `DSV-RD-2026-100011`, so the capture is matched by the document (match 1.00) and a clean record is approved by the system (SPEC 24.15). Through an arrival QR code the order is pre-linked but never auto-approved (basis `arrival`), so the pitch uses the capture-link QR. Every further record for the same order and moment is flagged `DUPLICATE_SUSPECTED` and waits for a clerk; the duplicate check compares with records whose extraction has already finished, so in a burst a few of the earliest captures can each be approved.
- **Rate limits.** `RATE_LIMIT_MULTIPLIER` (default 1) multiplies the per-IP limits of the capture upload (30/min) and of the public lookups (token pages 120, status poll 300, files 60 per minute). A room behind one Wi-Fi shares one IP; the pitch instance sets 10.
- **Pitch capture link.** `PITCH_CAPTURE_TOKEN` (32 to 200 URL-safe characters, secret) makes the seed create or renew a capture link with exactly that token, labelled "Delivery to Sarajevo", order hint `DSV-RD-2026-100011`, valid `CAPTURE_LINK_DAYS`. It is a plain capture link (basis `document`, so a clean record can be approved automatically); the demo reset keeps it. The token is set in the Render dashboard only, never committed.
- **Empty inbox.** `DEMO_SEED_RECORDS=false` makes the admin demo reset leave the inbox empty (the four pre-processed records are not seeded); default true. Orders, users, the API key and the Demo dock link are kept as before.
- **Route checker.** Bosnia and Herzegovina is not an e-CMR Protocol party in `data/ecmr-parties.json`, so the route tab says "print required" for this trip (advisory).
- **Printable CMR.** `pnpm fixtures:pitch` renders `pitch/cmr-air-distillations.png` and `.pdf` (A4, signed box 24, stamp) and the mock data from the template in `fixtures/templates/`. Dates are absolute (pickup 2026-12-01, delivery 2026-12-02), valid for the date plausibility window (-120 to +7 days of capture).
- **Load test.** `pnpm load:capture -- --token <capture link token> [--url ...] [--count 30]` sends N concurrent uploads and reports codes, latency and end state. It writes records; a non-local URL needs `--allow-remote`. Local result (production build, 384 MB heap, mock latency 800 ms): 30 simultaneous uploads accepted in 3.8 s, all processed after about 35 s.

### 24.17 Pitch archive: decided records for search and audit (2026-12-05)

User decision for the pitch of 2026-12-09: the back office already holds some records, so search, filters and the audit trail can be shown before the live capture; the route column leaves the records list.

- **Archive records.** `DEMO_ARCHIVE_RECORDS=true` (default false) makes the admin demo reset build 16 invented deliveries from `prisma/seed-data/archive-records.ts` (orders `DSV-RD-2026-100201` to `-100216`, all parties invented with "Test" in the name, 12 countries). `pnpm pitch:archive` does the same locally (idempotent by capture key). The records are spread over the 27 days before the reset: 9 approved automatically (one with reservations at loading, a warning only), 3 approved by a clerk (one with a note on delivery reservations; one after correcting a misread weight; one approved automatically, then the clerk corrected a misread order reference, which reopened it, and approved again), 1 rejected (box 24 not signed), 3 open in the review queue (reservations at delivery, missing signature, weight differs from the order).
- **What is real and what is staged.** Each record goes through `createCmr`, the extraction pipeline, the decision step and the office functions, so flags, matching, the automatic approval, versions and the hash chain are the product's own. Staged, and labelled: the reading comes from a mock client with the prepared data (provider `mock`, model `mock/pitch-archive`), and the timestamps (events, versions, `capturedAt`, `createdAt`) follow the invented history through a seed-only clock (`withSeedClock`, `lib/cmr/ids.ts`), never used by requests or workers. The photo is a generic fixture image with a strip "Sample image, not this consignment"; it does not show the record's data. No route check is queued for archive records.
- **Records list.** The route verdict column is removed from the inbox (the verdict stays on the record's Route tab and in the API). The free-text search also matches the delivery city.
