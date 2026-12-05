# Pitch demo script (about 10 minutes)

Scope: Module B (digitize), the back office, the route checker and the API. Module A (create a digital CMR) is not built and is not part of this pitch. Presentation date: 2026-12-09, first test run: 2026-12-02. The script is SPEC section 21 steps 1 to 3, 5 and 6, rewritten around the arrival QR code (SPEC 24.12, 24.14). Deployment and reset details are in `docs/DEPLOY.md`.

Placeholders to fill in after plan 03-11 and 03-12: locked model slug (`docs/EVAL.md`, line starting `Locked setting:`), service URL, admin user name.

## Setup before you start

- Instance: the hosted Render service, warm, with the admin logged in on the laptop (office, EN) and one phone in the field (driver, EN or the driver's own language).
- The inbox holds the pre-processed demo records (four records from recorded real model output; those that match their order are approved by the system, the rest are in Needs review) after the reset button was pressed.
- One printed arrival sheet (terminal, gate, big QR code) for order 100002, and the printed invented CMR `pod-clean-100002` with a drawn box 24 signature, plus the printed `pod-reservations-100008`.
- A request catcher URL registered as a webhook target (Admin, Integrations) and the demo API key (`SEED_API_KEY`) at hand for the `curl` step.

## Script

### 1. The problem (30 s)

Say: Today a paper CMR is scanned, typed and archived by hand, often days after delivery, and the signed copy after delivery is what triggers invoicing and subcontractor payment. The person at the dock is usually a subcontracted driver, not a DSV employee, so there is no login and no app install.
Show: a crumpled paper CMR.

### 2. Arrival QR, one picture (3 min)

Say: A truck arrives at a terminal gate. The yard system knows the order. The office creates an individual QR code for this visit (terminal, gate, order). The driver scans it with the phone camera.
Click and show:
1. Office: Arrivals, create (order 100002, terminal, gate), open the A4 sheet with the QR code. (Or use the printed sheet.)
2. Phone: scan the QR code, `/a/<token>` shows terminal, gate and order and one big button "Take a picture".
3. The consignee signs box 24 on the paper. The driver taps the button, takes one picture, checks the photo (page count, blur warning), ticks that the document is readable and signed, and sends. The receipt appears at once.
4. Say: nothing is trusted yet. The model reads the page in the background.
5. Office: the inbox shows the record in Needs review within about a minute. Open it: image on the left, extracted fields with confidence on the right, matched to order 100002 by the printed reference, box 24 evidence shown. A clean record that matches its order is already approved by the system (chip "Approved automatically, match 100 %"); a clerk is only asked when the match is below 80 % or a hard-stop flag is set (set `AUTO_APPROVE_MIN_MATCH=2` on the instance to show the all-clerk flow instead, and approve it by hand).
Say: the model may be slow or wrong, so the screen shows confidence per field and flags; unreadable means empty, never invented.

### 3. A POD with reservations (2 min)

Show: capture the printed `pod-reservations-100008` the same way (or open the pre-processed record).
Say and click: the consignee's reservations in box 24 raise a flag in the review queue. The clerk reads the reservation, decides, approves. This is the case that matters for claims.

### 4. Integration: API, webhook, verify, tamper (2 min)

Say: DSV's systems get the record without anyone typing.
Click and show:
1. Terminal: `curl` the approved record with the demo API key (`GET /api/v1/cmrs/{id}`), show the order, the status and the proof of delivery fields.
2. Admin, Integrations: the webhook delivery log with the signed `cmr.approved` event (compare the `X-CMR-Signature` header as in `docs/API.md`).
3. Open the verify page of the record: "Integrity check passed: this record has not changed since it was received". Every change is a new version and the audit log is hash-chained.
4. Run the tamper script against the hosted database (`pnpm tamper:demo -- <publicId>`), reload the verify page: "Integrity check failed". Press the demo reset afterwards.

### 5. KPIs (30 s)

Show: the KPI strip: records today, median minutes from capture to approval, open reviews by flag. Say: this is the back office work that falls away: no scanning and no typing, only a decision.

### 6. Route checker (1 min, advisory)

Show: a record with an order, Route tab. It shows the countries crossed on a real truck route for the transport date and says whether the trip could run on a digital CMR alone or needs a paper print.
Say: the result is advisory. The rules are data files with a checked-on date and a source, not hard-coded.

### 7. Close (30 s)

Say: scanning is a verified digital copy of the paper CMR. The next step is Module A, creating the digital CMR (eCMR-ready) from the DSV order, which is not built yet.

## Pitch-day act-out: the A.I.R. Distillations delivery (dry run 2026-12-03, pitch 2026-12-09)

The room plays one delivery: 10 crates of non-alcoholic drinks from A.I.R. Distillations (Antwerpen) to a restaurant in Sarajevo, driver Moritz Klement of Moritz GmbH & Co. KG (order `DSV-RD-2026-100011`, SPEC 24.16). Everybody scans the same capture-link QR code and sends a photo of the printed CMR at the same time.

**What is mocked, say it on stage.** The instance runs `EXTRACTION_MODE=mock` with `MOCK_FORCE_SCENARIO=pitch-air-distillations`: whatever photo is sent, the "reading" returns the prepared CMR data (no model is called, records show provider `mock`). Matching, flags, the automatic approval, the audit chain and the route check are the real code.

**Render settings** (dashboard, then redeploy; `render.yaml` documents them but the service was created by hand): `EXTRACTION_MODE=mock`, `MOCK_FORCE_SCENARIO=pitch-air-distillations`, `MOCK_LATENCY_MS=800`, `RATE_LIMIT_MULTIPLIER=10`, `DEMO_SEED_RECORDS=false`, `DEMO_ARCHIVE_RECORDS=true`, `PITCH_CAPTURE_TOKEN=<32+ random URL-safe characters, secret>`, `ALLOW_DEMO_RESET=true`.

**Before the run**
1. Warm the service (`/api/health`, expect `workers: true`, `mode: mock`), then Admin, Demo reset, type `RESET` (takes about half a minute): the records list holds the 16 archive records of the past four weeks (SPEC 24.17) and the order list holds `DSV-RD-2026-100011`. The review queue shows the 3 open ones; Status "All" shows all 16.
2. Print `pitch/cmr-air-distillations.pdf` (A4, box 24 is signed and stamped; the order reference is the dashed sticker in box 18). A few copies, or show it on a screen.
3. Show the **pitch QR code** (`pitch/qr-delivery-sarajevo.png`, or the A4 sheet `pitch/qr-delivery-sarajevo.pdf`). It is a capture link labelled "Delivery to Sarajevo" with the order hint `DSV-RD-2026-100011`, created by the seed from the secret `PITCH_CAPTURE_TOKEN` (Render environment), so it exists without anyone logging in; Admin, Capture QR codes lists it as well. Not an arrival QR: an arrival pre-links the order but is never approved automatically (SPEC 24.15). The QR file holds the token, so do not publish it beyond the room.
4. Optional safety net: run `pnpm load:capture -- --url <service> --token <demo dock token> --allow-remote --count 30` the day before, then reset again. It proves the instance takes 30 simultaneous uploads (locally: all accepted in 3.8 s, all processed in about 35 s).

**Search and audit (before or after the live capture).** Records, Status "All", then type in the search box: a city (`Wrocław`, `Lyon`, `Wien`), a consignee (`Csepel`), an order (`100208`) or a receipt number. Filters: flag `Delivery reservations`, moment `Pickup`, a date range. Open `DSV-RD-2026-100208` (weight corrected by a clerk) or `-100209` (approved automatically, then the clerk corrected the order reference, which reopened it, and approved again): the Versions and Audit trail tabs show each step, and the chain is valid. `-100206` is the rejected one. Say it: these records are invented, read by the mock, dated back by the seed, and their photos are sample images, not the consignment.

**What the room sees**
- Phones: scan, take a picture of the printed CMR, tick, send, receipt.
- Back office (Records, refresh): records appear for order `DSV-RD-2026-100011`, consignee in Sarajevo. The earliest clean record is **approved automatically** (match 100 %). Every further record for the same order and moment is flagged **Possible duplicate** and waits for a clerk: in a burst a few early ones can be approved. That is the duplicate check working, say so; approve or reject a few by hand, the audit trail follows.
- Route tab: the trip Antwerpen to Sarajevo says **print required**, because Bosnia and Herzegovina is not a party to the e-CMR Protocol in the dated rules file (advisory).

**If many phones fail:** a 429 or an error on the phone means the per-IP limits (everyone behind one Wi-Fi shares an IP); the phone queue retries on its own. Raise `RATE_LIMIT_MULTIPLIER`. After the pitch set `ALLOW_DEMO_RESET` back to `false`.

## What we say honestly

- The model is a free OpenRouter model (`<locked model slug, see docs/EVAL.md>`). Free endpoints may log prompts, therefore only invented documents are ever sent. It can be slow and it makes mistakes; that is why a clerk still decides every record that matches its order below 80 % or carries a hard-stop flag (SPEC 24.15).
- Hosting is Render Free: the service can have cold starts of about a minute and the free database expires after 30 days and has no backups.
- NL and PL driver texts are machine-translated and have not been reviewed by a native speaker. The office is EN and DE only.
- The route checker is advisory, based on a dated rules file.
- A scanned paper CMR is a "verified digital copy". Nothing here is claimed to be equivalent in law to an eCMR, and this app is not a certified eFTI platform.
- Module A (create a digital CMR) is not built.
- The quality thresholds for the photo check are uncalibrated (one Android photo, no iPhone photo; see `docs/DEVICES.md`).
- No DSV logo or branding is used, all data is invented.

## Pre-pitch checklist

1. Warm the service: open `/api/health` a few minutes before (expect `ok`, `db`, `workers: true`); the keep-alive pinger should already run.
2. Log in as admin, Admin, Demo reset, type `RESET`, press the button. Check the summary: `seeded` should list the four stems and `missing` should be empty. The inbox shows the pre-processed records.
3. Phones charged, camera permission and language set, one capture through `/a/<token>` rehearsed after the reset.
4. QR sheets printed after the latest reset or database recreation (tokens change when the database is recreated).
5. Check the shared daily cap of the free model (50 requests per UTC day for the whole account, reset 00:00 UTC). Hosted captures and any eval run spend the same cap. **No eval-script runs and no check:model pings on the pitch day.**
6. The database is not expired (dashboard, Info) and `ALLOW_DEMO_RESET` is still `true` for the reset button.
7. API key, webhook catcher URL and the tamper command ready.

## Fallback chain (use in this order)

1. **Live model.** The normal path. If a live call stalls or fails, `EXTRACTION_FALLBACK=replay` answers from a recording where one exists.
2. **Pre-processed inbox records.** The four seeded records (real recorded model output run through the normal parser and pipeline) are already in the inbox (approved automatically or in Needs review, depending on the match). Continue the story with them: open, approve, flags, API, verify. Limit: they show the model output, not the live capture.
3. **Replay for fixture uploads only.** Set `EXTRACTION_MODE=replay` (or rely on the fallback): upload the fixture image files from the laptop instead of a camera photo. Replay matches by explicit scenario, file name stem, exact sha256, then a perceptual hash. A camera photo of a printed page cannot be matched to a recording; a miss fails visibly and never invents values. Limit: only the demo fixtures work.
4. **Mock mode.** Set `EXTRACTION_MODE=mock` in the Render dashboard and redeploy (about 1 to 3 minutes, plus a cold start). The mock returns canned results by scenario and must be called out as such. Last resort only.

After the presentation on 2026-12-09, set `ALLOW_DEMO_RESET` back to `false` on the service.
