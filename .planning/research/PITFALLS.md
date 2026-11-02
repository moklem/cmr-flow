# Domain Pitfalls

**Domain:** CMR digitalization PWA (vision-AI extraction of paper CMRs, digital CMR creation with signatures, route-based e-CMR validity checker, hash-chained audit log), used by drivers on old phones
**Project:** CMR Flow (student prototype for DSV)
**Researched:** 2026-11-02
**Overall confidence:** MEDIUM (verified items marked HIGH; legal readings and iOS details MEDIUM or LOW where flagged)

Phase names refer to SPEC §22: M0 Scaffold, M1 Core domain, M2 Module B backend, M3 Module B frontend, M4 Back office, M5 Route checker, M6 Module A, M7 API, M8 Hardening.

---

## 0. Spec / CLAUDE.md issues found during research (fix before coding)

These are concrete defects in the current docs. Each is cheap to fix now and expensive to find later.

| # | Issue | Evidence | Fix | Phase |
|---|-------|----------|-----|-------|
| S1 | **OpenRouter model slug is probably wrong.** `.env.example` and CLAUDE.md say `anthropic/claude-sonnet-5-5` (dashes). OpenRouter's catalog uses a dot: `anthropic/claude-sonnet-5.5` (dated variant `anthropic/claude-sonnet-5.5-20260928`; moving alias `~anthropic/claude-sonnet-latest`). The dashed form is the native Anthropic API ID, not the OpenRouter slug. | openrouter.ai/anthropic/claude-sonnet-5.5 (HIGH for slug, fetched) | Default `EXTRACTION_MODEL=anthropic/claude-sonnet-5.5`. Add a boot-time check against `GET /api/v1/models` (slug exists, supports `tools`, accepts image input). Never use the `~...-latest` alias (eval results become irreproducible). | M0 |
| S2 | **"Original image never altered" vs. NFR-06 "re-encoded server-side with sharp".** Re-encoding changes the bytes, so the stored sha256 no longer proves what the phone produced. | SPEC §15 NFR-06 vs CLAUDE.md principle 2 | Store exactly the bytes received and hash them (the "original"). Derive a sharp-processed copy (auto-orient, strip EXIF/GPS, downscale) only for the model and thumbnails, as a separate `FileRef` kind. Validate MIME by magic bytes, not by header. | M2 |
| S3 | **Blur check on a 512 px downscale (FR-B-06).** At 512 px an A4 page's 10 pt text strokes are sub-pixel, so a perfectly sharp but mostly white form scores a low Laplacian variance. | Domain reasoning (MEDIUM) | Compute on a ~1024 px version, or on the densest text region, and calibrate thresholds from at least 20 real phone photos (sharp vs. blurred) before shipping. Keep "Use anyway" always available. | M3 |
| S4 | **Nested `{value, confidence, source}` for every leaf (FR-B-10) makes output tokens 3x and threatens the 60 s goal.** Output generation, not upload, dominates latency. See Pitfall C3. | Domain reasoning (MEDIUM) | Flatten the schema; confidence only for key fields; derive `source` in code. | M2 |
| S5 | **R3 cites Directive (EU) 2020/1057 as the basis for "digital CMR accepted at roadside checks".** That directive is the road-transport posting-of-drivers lex specialis; its Art. 1 deals with administrative requirements and documents available at roadside checks, not with e-CMR validity in transit countries. The "industry reading" caveat in the rule is right, but the UI string reads like a legal statement. | Commission TRACE II guidance, Irish SI 438/2022 (MEDIUM; could not retrieve Art. 1 text) | Reword to "Roadside authorities are expected to accept electronic transport documents (industry reading, TransFollow). Not legal advice." Keep `basis` field and `sourceUrl` pointing at primary text. Have a team member read Art. 1(11)-(12) in EUR-Lex before the demo. | M1 / M5 |
| S6 | **`@serwist/next` vs Turbopack.** Next 16 defaults to Turbopack. Serwist now ships `@serwist/turbopack` (`createSerwistRoute`), but community sources say Serwist is disabled in dev under Turbopack and production support is not officially confirmed for Next 16. | serwist.pages.dev/docs/next/turbo (MEDIUM) | Spike in M0: run a production build, install on a real phone, go offline, reload `/s/<token>`. If it fails, build with `--webpack` or hand-write a ~60 line service worker. Decide in M0, not M8. | M0 |
| S7 | **`pdf-lib` standard fonts cannot encode Polish (ł, ą, ę, ś, ż, ź, ć, ń) or other non-WinAnsi glyphs.** It throws `WinAnsi cannot encode "..."` at draw time, in production, on a driver's name. | pdf-lib issue #1152 (HIGH) | `pdfDoc.registerFontkit(fontkit)` and embed a TTF (Noto Sans or Roboto, OFL) from the first PDF commit. Add a unit test that renders "Łódź Żółć Müller Çelik" . Also write your own text wrapping; pdf-lib has none. | M6 |
| S8 | **Prisma 7 changes** (if `pnpm add prisma` resolves to v7): driver adapter required (`@prisma/adapter-pg`), `prisma.config.ts` replaces URL in schema, generator `prisma-client` with mandatory `output`, ESM only, `.env` no longer auto-loaded, Node >= 20.19. | prisma.io upgrade guide (HIGH) | Pin versions in M0, record in STACK.md. Run `prisma generate` in the Render build command and CI. | M0 |
| S9 | **pg-boss majors differ** (v10 added policy queues and `createQueue()`, v12 needs Node >= 22.12, retention/retry options moved to per-queue options and are fixed at queue creation). | pg-boss releases, Supabase PR (MEDIUM) | Read the current README before M0 wiring; create every queue explicitly at worker boot; after changing queue options in code, delete and recreate the queue locally. | M0 |
| S10 | **No legal-claim text for the public `/v/` page says what "chain ✓" means.** Users will read a green tick as "authentic and legally valid". | SPEC §14 FR-T-04 | Label: "Integrity check passed: this record has not changed since it was received by CMR Flow on {date}". Never "authentic", "valid" or "certified". | M4 / M6 |

---

## Critical Pitfalls

Mistakes that cause rewrites, a failed demo, or a misleading legal claim.

### C1: Model "completes" fields instead of reading them (hallucination by plausibility)
**What goes wrong:** The model fills box 18 with a perfectly formatted `DSV-RD-2026-100002` that is not on the page, invents a plate, normalises a smudged date to a plausible one, or reads "1.250" kg as 1.25 kg. Giving the regex (`DSV_ORDER_REF_REGEX`) or example values in the prompt makes it worse: the model copies the pattern. Synthetic fixtures (typed fonts) hide the problem because the answers are all present.
**Why it happens:** Vision LLMs are trained to produce coherent documents. `null` is the least likely token when the form "should" contain a value. Prompt rule "never guess" reduces but does not remove this.
**Consequences:** A wrong order ref matches the wrong order, auto-approval fires, invoice and subcontractor payment go to the wrong job. Worse than no automation.
**Prevention:**
- Do not put example values or the full regex in the prompt. Describe the pattern in words ("starts with DSV-RD, then year and six digits") and validate in code.
- Treat order-ref match as the strongest check: an extracted ref that is not in the order table is `ORDER_UNMATCHED` (block), never fuzzy-accepted.
- Cross-field consistency in code: package/weight sums, date order, plate vs. order plate, consignee name vs. order. A mismatch caps confidence at 0.5 (already in §18; make it a tested pure function).
- For key fields require a short verbatim `evidence` string (the text as read) in the tool output, but only for ~8 key fields to limit tokens. Reject extractions where evidence is empty while value is not null.
- Add negative fixtures to the eval set: blank box 18, smudged box 18, blank box 24, a page that is the back side (terms) only.
- Parse European numbers explicitly in code (`1.250,5`, `1 250`, `1,250`) from a string the model returns verbatim, instead of trusting its numeric normalisation. Ask the model for `weightRaw` and `weightUnit`.
**Warning signs:** Eval shows high "exact match" but wrong values on negative fixtures; 100% of order refs "found" on pages that have none; identical confidence values across fields.
**Phase:** M2 (prompt, validators), M8 (eval with negative fixtures).

### C2: Self-reported confidence is not calibrated, and auto-approval leans on it
**What goes wrong:** Models report 0.9 to 0.98 for almost everything, including wrong values. With `AUTO_APPROVE_THRESHOLD=0.9`, the threshold is cleared by default and the "approval gate" is effectively off.
**Why it happens:** Verbalised confidence is a stylistic output, not a probability. `min(modelConfidence, ruleConfidence)` only helps where a rule fires.
**Consequences:** Demo looks good on clean fixtures; real-world false auto-approvals; the thesis "AI is not trusted blindly" is contradicted by the design.
**Prevention:**
- Make **independent signals** the approval gate: exact order-ref match, rule validators, order comparison (consignee, city, packages, weight within 5 %), and for PODs the box-24 evidence. Model confidence is a tie-breaker only.
- Calibrate: on the eval set, print a reliability table (confidence bucket vs. actual accuracy). Set thresholds from that table and record it in `docs/PROGRESS.md`.
- Always require a human tap for box 24 on delivery PODs unless every independent signal agrees (see C5).
- Random audit sampling: send e.g. 10 % of auto-approved records to the review queue (flag `SAMPLED_AUDIT`, info) and show the miss rate in KPIs. This is cheap, defensible, and a good demo talking point.
**Warning signs:** Histogram of model confidences has one spike near 0.95; zero records ever land in review in the eval.
**Phase:** M2 (gate design), M8 (calibration table).

### C3: Tool schema too wide and deep; output tokens blow the 60 s budget
**What goes wrong:** §8 has ~60 leaves. Wrapping each in `{value, confidence, source}` makes ~180 values plus nested objects (goods lines, parties, signatures). Output of 3 to 6k tokens at typical decode speed is 40 to 90 s before upload, queue and validation. The model also drifts on deep schemas: missing required keys, `value` returned as an object where a string is expected, arrays of 1 returned as a bare object, nested objects returned as JSON-encoded strings.
**Why it happens:** The schema was designed for the data model (§8), not for the model's output cost.
**Consequences:** NFR-01 (p95 < 60 s) fails live; zod parse failures on every third extraction; retry at lower resolution (FR-B-12) does not fix a schema problem.
**Prevention:**
- Separate the **wire schema** from the domain schema. The model returns a flat, compact object: plain values for most fields, `{v, c}` only for the ~10 key fields plus the three signatures. A pure `toCmrFields(wire)` mapper builds §8 (source and unwrapping done in code).
- Limit depth to 3. Use enums for `formLayout`, countries (ISO alpha-2 pattern), dates as `YYYY-MM-DD | null`.
- Set `max_tokens` explicitly and check `finish_reason`. `length` means truncated JSON: do not `JSON.parse` blindly; treat as `EXTRACTION_FAILED` path.
- Tolerant parse step before zod: if a field that should be an object arrives as a JSON string, parse once. Log every repair (LOW confidence this occurs on your provider; the log tells you).
- Disable reasoning/extended thinking for this call. Anthropic does not allow forced `tool_choice` together with extended thinking (MEDIUM, verify on the OpenRouter model page); and thinking tokens add seconds.
- Optional if still slow: two-phase extraction. Phase 1 (key fields + signatures, small schema) completes the confirm screen; phase 2 (remaining boxes) fills the back-office record asynchronously.
- Measure in the first live spike (see T1): tokens in/out and wall time for 1 and 2 pages.
**Warning signs:** `completion_tokens` > 2500 per call; p50 over 25 s on the spike; schema JSON larger than the system prompt.
**Phase:** M2 (design), spike on first day the OpenRouter key arrives.

### C4: OpenRouter routing: slug drift, silent provider fallback, data retention, soft `tools`
**What goes wrong:**
1. Slug typo or retired slug returns 400/404 on the demo day (see S1).
2. Default routing may send the same request to different upstream providers (first-party Anthropic, Bedrock, Vertex) with different latency, regions, and retention. OpenRouter's own docs: tools and response format are only a *soft preference* even with `require_parameters: false`, and `data_collection` defaults to `allow`.
3. "Zero data retention" is not default. With `provider.zdr: true`, first-party Anthropic endpoints are dropped and only Bedrock/Vertex remain; Vertex "Safety Retention" can keep flagged prompts up to 90 days; OpenRouter announced screening of all inference requests from 2026-10-27 (flagged content may be retained). So "no retention" cannot be promised, only "ZDR-preferred routing".
4. EU hosting (Render Frankfurt) does not mean the images stay in the EU; the model call may be served in the US.
5. Free `:free` variants and low credit balance: 429 and 402 errors during the demo.
**Prevention:**
- Request body always includes `provider: { require_parameters: true, data_collection: "deny", zdr: true, allow_fallbacks: true }` (fallbacks allowed but only among compliant endpoints). Verify the exact field names against the current OpenRouter docs in M2 (provider-routing page fetched: fields confirmed).
- Record the **actual** provider and model returned in the response in `extraction` JSON and log it per call (feeds PRIVACY.md and debugging).
- `docs/PRIVACY.md`: state plainly that images are sent to a third-party processor via OpenRouter, which upstream providers were observed, that ZDR is requested, and that real data must not be used until legal review. Check whether EU in-region routing is available for your account/model and note it either way.
- Handle 402, 429, 5xx, and 408 distinctly: 429/5xx retry with backoff via pg-boss; 402/401/404 fail fast with a clear flag and an alert in logs (retrying will not help).
- Keep a small credit buffer, and set a per-key spending limit on OpenRouter. Pre-run the 3 demo scans an hour before the demo.
- Never use `:free` models for anything in the demo path.
**Warning signs:** Latency varies 3x between identical calls; response `provider` field changes between runs; 400 "model not found".
**Phase:** M0 (env + boot check), M2 (client), M8 (privacy doc).

### C5: Signature and stamp false positives, and the driver confirming his own proof of payment
**What goes wrong:** The POD decision (box 24 signed) drives invoicing and subcontractor payment. Models report a signature because they see the printed word "Signature", a pre-printed line, the carrier's own stamp, or the sender's signature from box 22 spilling over. The person who taps "It is there" on the POD hint (FR-B-19) is the driver, who is paid if the answer is yes.
**Why it happens:** Signature presence is a visual judgement with ambiguous instances; and the confirmation UI asks the interested party. Also automation bias: users tap *Confirm* on a screen with amber fields without reading.
**Consequences:** Payment released without real receipt. The most expensive error in the system, and the one a DSV auditor will ask about.
**Prevention:**
- Ask the model for **bounding box or region description + what the mark looks like** (ink strokes / stamp text) per box 22, 23, 24, not just booleans; store as evidence. Show a cropped box 24 on the confirm screen so the human looks at the actual thing.
- Asymmetric risk: bias prompt and thresholds toward "not detected". A false negative costs one tap; a false positive costs money.
- `POD_SIGNATURE_DISPUTED` must **never** be auto-approved (it is `warn`, so FR-B-20 already blocks it; add a unit test that pins this).
- Separate fields: `signaturePresent`, `stampPresent`, `signerNameLegible`, `dateHandwritten`. A date without a signature is not a POD.
- Measure and report **false-signature rate** (SPEC §18) with at least 5 negative fixtures (blank box 24, label only, stamp of carrier in box 24, signature in wrong box). Target 0 on the fixture set.
- Confirm UI: require an explicit choice per amber field (radio "correct / edit"), not a single global Confirm. The Confirm button stays disabled until all amber fields are acknowledged.
**Warning signs:** All fixtures pass; no negative fixtures exist; the POD hint is never shown in e2e.
**Phase:** M2 (prompt, flags), M3 (confirm UI), M8 (eval).

### C6: Hash chain that cannot be verified after a database round-trip
**What goes wrong:** `verifyChain` fails on a perfectly untouched record, or worse, passes while data was edited.
**Why it happens (all seen in similar projects):**
1. Hash input is computed from a JS object, but verification re-reads from Postgres `jsonb`, which reorders keys, drops whitespace, and normalises numbers (`1.0` becomes `1`, large decimals change, `-0`).
2. `at` is a JS `Date` (ms precision), DB default `now()` is microseconds; or Prisma returns `Date` and the hash used `toString()`.
3. `Date` inside `Json` fields is serialised by `JSON.stringify` to ISO strings on write, but on read it comes back a **string**, so the canonical form of the in-memory object (with Date) differs from the canonical form of the stored one.
4. `undefined` vs `null`, `NaN`, unicode normalisation (NFC vs NFD of names such as "Müller").
5. Canonicalisation implemented ad hoc (sort keys but not nested arrays of objects, or different handling of escapes).
**Consequences:** The tamper demo works but a clean record "fails" in front of the audience; or `/verify` is green after a real edit because the hash only covered a subset.
**Prevention:**
- Use RFC 8785 JCS (the `canonicalize` npm package) rather than hand-rolling, and use it on **plain JSON-safe values only**. Add `toJsonSafe()` that converts Dates to ISO strings (always `.toISOString()` with ms and `Z`) before hashing and before writing.
- **Store the exact canonical string** that was hashed (`canonical Text` column on `AuditEvent` and `CmrVersion`), hash that string with sha256, and have `verifyChain` hash the stored string and *also* check that `JSON.parse(canonical)` equals the `jsonb` column. This removes the round-trip ambiguity and still detects edits to either.
- Set `at` in application code (single ISO ms string), do not rely on DB `now()`; store it as `timestamptz(3)` or as text.
- Property test: for random payloads (unicode, floats, nested arrays, nulls), `hash(parse(stringify(x))) === hash(x)` after a real Postgres round-trip (integration test, not just in-memory).
- Include in the hashed payload: `cmrId`, `seq`, `type`, `actor`, `payload`, `at`, `prevHash`. The spec formula `sha256(prevHash + canonical({...}))` concatenates without a separator; use a delimiter or hash a canonical object that contains `prevHash` to avoid ambiguity.
**Warning signs:** Verify passes only in unit tests with in-memory objects; any test that does not hit the DB.
**Phase:** M1 (pure functions + one DB round-trip integration test).

### C7: Append race and empty-chain lock hole
**What goes wrong:** Two concurrent appends (e.g. `extracted` from the worker and `confirmed` from the phone, or a pg-boss retry) read the same last event and produce the same `seq`, or one request fails with a unique violation and the event is lost.
**Why it happens:** `SELECT ... FOR UPDATE` on the "last event" locks nothing when no event exists yet (first append). Under READ COMMITTED two transactions can both see an empty chain. Prisma `$transaction` interactive mode with `$queryRaw` also needs the lock to be taken inside the same transaction client.
**Prevention:**
- Lock the **parent row** instead: `SELECT id FROM "CmrRecord" WHERE id = $1 FOR UPDATE`, or `pg_advisory_xact_lock(hashtextextended(cmrId, 0))`, as the first statement of the transaction. Then read the last event, compute, insert.
- Keep `@@unique([cmrId, seq])` as the safety net and retry once on `P2002`.
- Make appends **idempotent** where retries exist: include a deterministic `eventKey` (e.g. `extract:<jobId>`) with a unique index, so a pg-boss retry does not append `extracted` twice.
- Do state change and event append in the **same** transaction (new version + audit event + record update), otherwise a crash leaves a version with no event.
- Concurrency test: 20 parallel `appendEvent` calls on a fresh chain, then `verifyChain` must pass with seq 1..20.
**Warning signs:** Occasional P2002 in worker logs; chains with gaps or duplicates.
**Phase:** M1.

### C8: Immutability triggers are bypassable and also break your own tooling
**What goes wrong:**
1. The app connects as the table owner (Render's default DB user is). The owner can `ALTER TABLE ... DISABLE TRIGGER`, `TRUNCATE`, or drop the trigger. A row-level `BEFORE UPDATE OR DELETE` trigger does not fire for `TRUNCATE`.
2. The tamper demo script must bypass your own trigger, and on managed Postgres you are not a superuser, so `SET session_replication_role = replica` fails.
3. Seeds, the demo reset script (M8) and Vitest cleanup do `DELETE`/`TRUNCATE` on protected tables and are rejected. `prisma migrate reset` works (it drops), but the in-between "reset demo data" step does not.
4. Hand-edited migration SQL for triggers: `prisma migrate dev --create-only` is needed; later `migrate dev` may regenerate or ignore. Prisma does not model triggers, so they are invisible to drift detection until a table is recreated.
**Prevention:**
- Two roles: `cmr_migrator` (owner, used for `migrate deploy`/`reset`) and `cmr_app` (runtime; `GRANT SELECT, INSERT` on the protected tables only; no UPDATE/DELETE/TRUNCATE). The trigger is the second layer. Document that the owner can still bypass: say "tamper-evident, not tamper-proof".
- Add a `BEFORE TRUNCATE ... FOR EACH STATEMENT` trigger as well.
- `scripts/tamper-demo.ts`: connect as owner, `ALTER TABLE "AuditEvent" DISABLE TRIGGER audit_immutable`, modify payload, re-enable in a `finally`. Print the warning "this bypass requires the owner role".
- Reset strategy decided in M1: tests use a fresh schema/DB per run (`prisma migrate reset --force --skip-seed` in CI, or `CREATE DATABASE cmr_test_<n>`), and the demo reset script drops and re-migrates. No per-test `deleteMany` on protected tables.
- Anchor the chain head outside the DB, otherwise someone with owner rights can rewrite every later hash and the chain "verifies". The webhook payloads, the PDF footer, and the receipt can carry the head hash of the chain at that moment. Mention this limitation honestly in the demo and PRIVACY/legal text.
**Warning signs:** `pnpm test` leaves rows behind or fails with "immutable"; the demo reset script is "TODO".
**Phase:** M1 (roles, triggers, reset strategy), M8 (Render role setup).

### C9: Immutable log vs. personal data (GDPR erasure)
**What goes wrong:** Actor data (typed name, device ID, IP, geo) is written into a hash-chained, trigger-protected table. A data subject deletion request, or the "retention job" (`RETENTION_DAYS`) cannot be honoured without breaking the chain.
**Prevention:** Keep personal data out of the hashed payload: store a pseudonymous `actorRef` (hash of deviceId + salt) in the chain and the readable name/IP/geo in a separate mutable `ActorProfile` table that can be erased. Verify still works after erasure. Collect geo only with consent and rounded. Document this design in PRIVACY.md. For the prototype this is a 30-minute decision in M1; retrofitting later means a migration of the chain.
**Phase:** M1.

### C10: Legal over-claiming
**What goes wrong:** UI, PDF, API docs, or the demo narration say "legally valid", "eCMR", "compliant", "certified", "eIDAS-signed", or the route banner reads as a ruling.
**Facts to keep straight (sources: UN depositary notification CN.294.2026; Commission eFTI page; trade sources):**
- A scanned paper CMR is a **verified digital copy**. It is evidence, not an eCMR. Say what "verified" means (automatic checks plus a named person confirmed the key fields), nothing more.
- Module A output: **digital CMR (eCMR-ready)**. A drawn signature plus a typed name is at most a simple electronic signature. The e-CMR Protocol requires a *reliable* electronic signature; Module A does not provide one, which is why the label is "ready", not "equivalent".
- The e-CMR Protocol: 42 parties as of 2026-10-30 (per project data; trade sources disagree on counts from 34 to 41, all pre-dating the 2026 accessions). **Serbia**: UN depositary action 2026-08-04, in force for Serbia 2026-11-02 (HIGH, UN notification). **Belgium**: signed, not ratified (MEDIUM: only trade sources; verify on UNTC). Several 2026 accessions (e.g. Montenegro, North Macedonia) were seen only in secondary sources: verify every entry added in 2026 on UNTC before the demo.
- "In force" per country is accession date + 90 days (Protocol Art. 8). The rule engine must key on `inForceDate`, not on "is a party" and not on the signature date.
- eFTI (Reg. (EU) 2020/1056): from 2027-07-09 authorities must accept eFTI data from **certified** platforms (HIGH on date from several sources; delegated and implementing act numbers vary between sources, so cite the Commission page, not an act number from memory). eFTI does not make eCMR mandatory, and does not apply to a scanned paper CMR. This app is not an eFTI platform.
- Route checker verdicts R3/R4 (transit rules) are **conservative practice, not law** (see S5). Keep the "Advisory, not legal advice" line next to the verdict, never only in a footer.
**Prevention:**
- A single `legalLabels` module (i18n keys) is the only place these strings come from; lint/test greps the repo for forbidden phrases: `legally equivalent`, `eFTI certified`, `compliant`, `valid eCMR`, `authentic`.
- The `/v/` page and PDF footer use the labels from S10.
- Do not describe the app as "an eCMR solution" in README, OpenAPI description, or email text.
**Warning signs:** Anyone on the team writes "eCMR" without "-ready" in UI copy; verdict banner colour is "green = legal".
**Phase:** M1 (label module), M4/M6 (UI), M7 (OpenAPI text), M8 (grep test).

### C11: Route checker date logic (Serbia case) and fail-open on unknown data
**What goes wrong:**
1. Comparing `Date` objects across timezones: `new Date("2026-11-02")` is UTC midnight; a Belgrade morning shipment on 2026-11-02 compares as the previous day in some zones. Seeds "relative to the seed run" combine badly with fixed-date orders 100006/100007.
2. Which date counts for a multi-day trip (pickup 2026-10-31, delivery 2026-11-03)? The spec uses `transportDate` only.
3. An unknown ISO code (`-99`, `XK`, a country missing in `ecmr-parties.json`) silently becomes "not a party, not EU" or, worse, gets skipped.
4. Rules stale: `checkedOn` older than 90 days only warns.
**Prevention:**
- Compare **date strings** (`YYYY-MM-DD`) lexicographically; `inForceDate <= transportDate` is inclusive and has a unit test on 2026-11-01, 11-02, 11-03 for RS. No `Date` in `evaluateRoute`.
- Define transport date = `takingOver.date` (planned pickup). If delivery date falls on the other side of any `inForceDate` of an endpoint country, add an info reason "status changes during the trip".
- **Fail closed**: unknown country code yields a reason `UNKNOWN_COUNTRY` and verdict at least `PRINT_RECOMMENDED`, with the code shown.
- `data/*.json` validated by zod at startup; fail the boot if `inForceDate` < `instrumentDate` or a code is not alpha-2.
- Test table from SPEC §19 plus: transportDate exactly 2026-11-02; Kosovo `XK`; a country in EU list missing from parties file.
**Phase:** M1 (pure engine), M5.

### C12: Idempotency and duplicate PODs on bad signal
**What goes wrong:** The upload times out on a weak connection after the server has stored the files; the client retries; two `CmrRecord`s exist for one POD. The queue replays after the driver reopened the app, producing a third. Back office sees duplicates, invoicing is triggered twice, webhooks fire twice.
**Prevention:**
- Client generates a UUID `clientCaptureId` per capture when the photo is taken (before anything is sent). Server: unique constraint on it; second request returns the existing `{publicId, statusUrl}` with 200.
- Upload one page per request (or two-step: create capture, then PUT pages by index with sha256), each idempotent by `(clientCaptureId, pageNo)`; finalize call enqueues `extract`. A 2 MB request completes on weak 3G far more often than 8 MB.
- Client timeouts via `AbortController` (e.g. 30 s per page), not `navigator.onLine` (which is `true` on captive portals and no-signal-but-WiFi). Exponential backoff with jitter.
- Duplicate detection also by content: same sha256 of page 1 within 7 days returns the existing record.
- Receipt: before server ack show "Pending, not yet sent" with the local ID; the official `publicId` only after the ack. Never show a receipt number the server does not know.
- Webhooks: include `id` (event UUID) so receivers can dedupe; document at-least-once delivery.
**Warning signs:** E2E "toggle offline then online" test missing; duplicate records in manual testing when the tab is reloaded during upload.
**Phase:** M2 (server), M3 (client).

---

## Moderate Pitfalls

### M-1: Extraction on real documents: handwriting, languages, layouts, copies
**What goes wrong and prevention:**
- **Layout swap.** IRU 2007 box 8 is carrier's reservations; the older template puts it at box 18, where IRU 2007 has "other indications". If the prompt asks "extract box 18" the model maps the wrong thing. Prompt by label meaning in the document's own language and explicitly list both numbering schemes (already in §18); add a `meta.formLayout` decision step and a test pair (same content on IRU2007 and LEGACY24 layout, both must produce the same semantic output). Also include a third "OTHER": company-printed custom CMRs, stickers placed over boxes, forms with only some boxes printed.
- **Multi-language labels** (DE, NL, PL, FR, plus CS/HU/RO/BG/TR in practice). Eval fixtures with at least DE and PL labels; require `languageDetected`; reservations text verbatim plus English gloss in a separate field (the gloss is model-generated, mark `source` accordingly and never use it as evidence).
- **Which copy and which page.** CMR sets have 3 to 4 colour copies (sender, consignee, carrier, extra). The back side has terms. Drivers photograph copy 1 or the back. Prompt for `pageNotes` and `copyColor`/`copyNumber`; if box 24 is on a different page than the one marked, merge across pages in code with the page index.
- **Carbon copies and ink.** Blue carbon on white has low contrast; client preprocessing should boost contrast moderately but never save over the original (S2).
- **Digits and dates.** 1/7, 4/9, 0/6; DD.MM.YY vs MM/DD; two-digit years; weights with thousands separators (C1). Date validators (§9.4 FR-B-13) must run in code with a configurable locale preference. Ask for `dateRaw` and parse in code.
- **Prompt injection by document.** A CMR page may contain text that addresses the AI directly (an instruction-override attempt). Forced tool call plus zod validation limits the damage; also treat all extracted strings as untrusted when rendering (React escapes by default; make sure PDF and CSV paths do too, and prefix cells beginning with `=`, `+`, `-`, `@` in CSV export to prevent formula injection).
**Phase:** M2 (prompt/validators), M8 (eval).

### M-2: Image handling for the model
**What goes wrong:** Sending 2400 px images adds upload time and tokens with no accuracy gain. Anthropic's vision pipeline downsizes images whose long edge exceeds roughly 1568 px (MEDIUM, from Anthropic vision guidance; verify) so extra pixels only cost bandwidth. Hand-written digits, though, benefit from not going too low. Base64 inflates payloads by 33 %. Per-image provider limits exist (about 5 MB per image on the direct API; verify via OpenRouter model page).
**Prevention:** Server-derived model copy at 1568 px long edge, JPEG q 85, ordered images-first then the text instructions; keep the client cap at 2400 px (for human zoom in back office) but send the smaller one. Test with the "retry at lower resolution" path: lower means 1024 px, and record which resolution produced the answer. Log image bytes per call.
**Phase:** M2.

### M-3: iOS Safari capture and canvas
**What goes wrong:**
- **Canvas size limits**: older iPhones fail or return a blank/black canvas for images above ~16.7 MP or when total canvas memory is exceeded; the quality check then reads "too dark" and the driver is told to retake a perfectly good photo. (MEDIUM; well documented historically for iOS.)
- **EXIF orientation double-rotation**: modern browsers (Chrome 81+, iOS 13.4+) apply EXIF orientation when drawing an `<img>` to canvas; manually applying it again rotates twice. `createImageBitmap(file, {imageOrientation})` options have been inconsistent in Safari.
- **Android tab discarded** while the camera app is in front: on low-memory phones the browser page is killed; when the user returns the `change` event never fires and in-memory state (selected moment, order hint, name) is gone.
- **`capture` attribute** ignored on some Android browsers (opens file picker) and on iOS skips the photo library; both acceptable, but test it.
- **Live viewfinder (`getUserMedia`)** (FR-B-04 "should"): HTTPS only; iOS asks permission repeatedly per session; frame grabs return video-resolution frames (often 1280x720 by default), not still-photo resolution; `ImageCapture.takePhoto()` is missing on Safari. Result: sharper-looking UI, worse images for handwriting.
**Prevention:**
- Downscale via a decode path that avoids huge canvases: `createImageBitmap(file, { resizeWidth, resizeQuality })` where supported, with a fallback that draws to a canvas at <= 2400 px after reading natural size from an `<img>`; verify the output is not uniformly black (sample pixels) before running the quality check.
- Test EXIF handling with the 8 orientation variants of one JPEG on a real iPhone and a real Android (use a published EXIF orientation test image set).
- Persist wizard state (`moment`, `orderHint`, name, language, in-progress pages) to `sessionStorage`/IndexedDB **before** opening the camera and restore on load.
- **Decision: skip the live viewfinder** (keep native capture only) unless M3 finishes early; native capture quality is higher on every phone tested in the field.
**Warning signs:** The black-photo "too dark" error on one device; photos arrive rotated 90 degrees.
**Phase:** M3.

### M-4: IndexedDB, eviction and Background Sync on iOS
**What goes wrong:**
- The offline queue in IndexedDB is the **only copy** of the POD photo until upload succeeds. Safari's ITP deletes script-writable storage after 7 days without interaction for sites used in the browser (not for home-screen apps in standalone mode, per WebKit staff statements; "minimal-ui" apps behave like browser tabs). Drivers will not install the app (principle 1).
- iOS has no Background Sync / Periodic Sync (sources: firt.dev, magicbell; undated, treat as MEDIUM). Relying on `sync` events means iOS never uploads in the background; Chrome Android does but only while the service worker can start.
- IndexedDB connections on Safari can be killed when the app is backgrounded ("Connection to Indexed Database server lost"); a long-lived `db` handle then fails on every call.
- Storing large Blobs: fine on modern iOS, but quota is small in private mode.
**Prevention:**
- App-level queue as the main mechanism; Background Sync only as a bonus. Triggers: page load, `visibilitychange` to visible, `online`, a 30 s timer while the page is open, and a manual "Send now" button.
- Reopen IndexedDB per operation (or on `onclose`); wrap in a tiny helper (`idb` library).
- Call `navigator.storage.persist()` (may be ignored; harmless).
- Show queue age; after 24 h in the queue show "Not sent yet! Open this page with signal" prominently. Optionally offer "Save photo to phone" (download link) as the user's own backup.
- Set honest expectations in the demo: "queue works while the app is reachable; iOS does not send in background".
**Phase:** M3, M8 (real-device test).

### M-5: Service worker caching traps with the App Router
**What goes wrong:**
- Precaching/caching HTML of `/s/[token]` caches a token-specific, server-rendered page; offline first load of a different token fails, or a stale page shows an expired link.
- After a deploy the cached HTML references JS chunks that no longer exist: `ChunkLoadError`, blank screen, mid-capture.
- App Router navigations fetch RSC payloads (`?_rsc=`); offline these fail even if the HTML shell is cached.
- Caching API GETs (`/api/internal/captures/{id}` polling) serves stale processing status forever; caching `/v/*` shows an old chain status.
- `skipWaiting()` + `clients.claim()` reloads clients while a driver is signing.
**Prevention:**
- Make the capture and driver flows **client-driven pages** whose data (order, CMR draft) is fetched through a small JSON API and cached in IndexedDB; the HTML shell is generic (token read on the client from `location`).
- Cache strategy: precache build assets only; navigation for `/s/*` and `/c/*` = NetworkFirst with timeout (3 s) and an offline fallback; **never** cache `/api/*`, `/v/*`, `/_next/data`, `?_rsc` responses beyond the shell.
- Update flow: new SW waits; show "Update available, tap to reload" only on idle screens (not during signing). Version the cache names with the build ID.
- Serwist is disabled in `next dev`; test the PWA only against `next build && next start` on a phone (use a tunnel or the Render preview). Add a Playwright test that loads the page, goes offline with `context.setOffline(true)`, reloads, and sees the shell.
**Phase:** M0 (spike, see S6), M3, M8.

### M-6: Large uploads, body limits, and Render
**What goes wrong:**
- Next.js body handling: Route Handlers have no small default limit, but if a **middleware/proxy** matches the upload path, Next clones the body and truncates beyond ~10 MB by default (MEDIUM; Next config `middlewareClientMaxBodySize` / proxy equivalent, verify in the version you use). Server Actions default to 1 MB (`serverActions.bodySizeLimit`). 4 pages x 10 MB is 40 MB of multipart.
- `Bytes` columns: Prisma loads the whole buffer in memory for each row; a `findMany` that includes `Blob.data` for a list page pulls hundreds of MB into the Node heap on a 512 MB Render instance.
- Render Starter instance memory (512 MB) can OOM during `next build` or when sharp processes several 10 MB images concurrently.
- Render web service **free** instances spin down after 15 minutes without traffic and take about a minute to wake (docs, HIGH); the pg-boss worker lives in that process, so webhooks and extraction stall while asleep and the first request after sleep times out the phone. Render free Postgres expires after a fixed period (30 days; 14-day grace) and is then deleted (docs, HIGH).
**Prevention:**
- Exclude `/api/internal/captures` from the middleware matcher; enforce limits yourself (<= 4 pages, <= 6 MB per page after client resize; reject by `Content-Length` early; magic-byte MIME check).
- Never `include` blob data; model `Blob` separately and fetch by id only on file download; stream (`Readable`) responses with `Cache-Control: private, no-store` and `Content-Disposition`.
- Run sharp with `sharp.concurrency(1)` and limit worker concurrency to 2.
- **Deploy on a paid always-on instance** (Starter) for demo week, and a paid Postgres; set a calendar reminder for any free-tier expiry. Add a `/api/health` endpoint that also checks the pg-boss worker heartbeat and queue depth; use Render health checks.
- Walking-skeleton deploy to Render at the end of M0 (hello page + DB + worker + migration), not in M8.
**Phase:** M0 (deploy skeleton), M2 (limits), M8.

### M-7: pg-boss worker started twice; connection exhaustion; Prisma in dev
**What goes wrong:**
- `instrumentation.ts` `register()` can run more than once in dev (known Next.js issues #51450, #77715) and in some hosting setups; on every hot reload the module re-evaluates. Two workers poll, which is harmless for pg-boss's `SKIP LOCKED` but doubles the connections and duplicates *non-DB side effects* (emails, webhook POSTs inside a handler that is not idempotent).
- `register()` runs for Edge and Node; importing `pg-boss` unguarded breaks the build.
- Each `PrismaClient` has its own pool; hot reload creates a new one per edit: `too many connections` after a dozen saves. pg-boss adds its own `pg` pool (default 10). Render Postgres plans have a small connection limit.
- Deploys on Render overlap old and new instance for a short time, so two workers run at once even in production.
**Prevention:**
- `if (process.env.NEXT_RUNTIME === 'nodejs') { const { startWorker } = await import('./lib/jobs/worker'); await startWorker(); }` with a `globalThis.__boss` singleton and `started` flag; `start()` and `work()` idempotent; `stop()` on `SIGTERM`.
- Prisma singleton on `globalThis` in dev; one pool size knob (`connection_limit` or adapter `max`) of 5; pg-boss `max: 4`.
- All handlers are idempotent (event keys from C7, webhook delivery rows with unique `(subscriptionId, eventId)`).
- Alternative that avoids all of this and is allowed by "worker in the same process" only as a convenience: a separate `pnpm worker` script run via a second Render service/background worker. For the demo, one process is fine if guarded; note the trade-off in `docs/PROGRESS.md`.
- Create queues explicitly at boot (S9). Log `queue.getQueueSize()` periodically.
**Warning signs:** Duplicate log lines "worker started"; `FATAL: too many connections`; two identical webhooks in the delivery log.
**Phase:** M0.

### M-8: Natural Earth point-in-polygon pitfalls
**What goes wrong:**
- `ISO_A2` is `-99` for France, Norway, Kosovo and others; use `ISO_A2_EH` (spec already says so; HIGH via Natural Earth docs and third-party README). Northern Cyprus and Somaliland still carry `-99` in `ISO_A2_EH`: map unknown to `UNKNOWN`, do not coerce.
- **Multipart feature bbox**: the France feature includes French Guiana, Réunion, etc.; Denmark includes Greenland; Norway Svalbard. A single bbox per feature covers half the planet and prefiltering is useless, or a Greenland polygon vs. a Danish point is tested needlessly. Build the bbox index per **polygon part**.
- **Generalisation (1:50m)**: borders and coastlines are simplified by up to a few km. Points near borders (Luxembourg, Liechtenstein, Basel/Geneva area, Rotterdam port, Hamburg harbour, Calais) can fall in the wrong country or in "no polygon" (sea). A tiny country (Luxembourg, Liechtenstein, Monaco, San Marino, Andorra) can be missed entirely at 1:110m; check they exist in the 50m file you bundle.
- **False ferry detection**: bridges and tunnels over water (Øresund, Great Belt, Channel Tunnel is a rail shuttle) and port approaches yield sample points in "sea". Counting "no polygon" as ferry flags Hamburg to Copenhagen as FERRY incorrectly.
- Sampling every 1 km misses crossings shorter than 1 km, but the spec's 2 km transit threshold already ignores those; keep the two numbers consistent and make the threshold a data value.
- Antimeridian/poles: irrelevant for the European scope. Do not spend time on it; add one assertion that routes outside lon -30..45, lat 30..72 return `routeQuality: "out_of_scope"`.
- Loading a 5 MB GeoJSON through `import` slows the webpack/Turbopack build; read it with `fs` at runtime from `data/` (and make sure the file is present in the Render build; with `output: 'standalone'` add `outputFileTracingIncludes`).
- Kosovo `XK`/Balkan routes: a transit through XK (e.g. Skopje direction) falls to R4 unless the data file has an entry; unknown must fail closed (C11).
**Prevention:**
- Country assignment for a sample point: point-in-polygon on parts; if none, nearest polygon within 5 km counts as that country (handles coast/generalisation); only beyond that is it sea.
- Ferry flag from ORS `extras.waycategory` bit for ferry **and** from long runs (> 5 km) of consecutive sea samples. Both agree for FERRY; waycategory alone for a ferry; sea-only is `SEA_SEGMENT` info without the FERRY label. Verify the bit value against ORS docs when implementing (do not hard-code from memory).
- Use the 3 recorded GeoJSON route fixtures (SPEC §20) including Rotterdam to Leeds (or its failure, see M-9), Hamburg to Poznań, Duisburg to Lille via BE. Assertions on the ordered country list, not on kilometres.
**Phase:** M5 (engine pure function first; the polygon walker is also pure and tested on fixtures).

### M-9: OpenRouteService geocoding and HGV routing
**What goes wrong:**
- **Coordinates order**: ORS and GeoJSON are `[lon, lat]`; Leaflet wants `[lat, lon]`. Classic: route drawn in Somalia.
- **Geocoding ambiguity** ("Neustadt", "Frankfurt", "Lyon" vs. street names): Pelias returns the best match with a `confidence` and `match_type`; taking `features[0]` blindly places Antwerp in the wrong country. Structured search with `country` and `postalcode` helps. Cache negative and low-confidence results too.
- **Snapping**: ORS directions default snaps within 350 m of a road; industrial yards, ports and warehouses fail with "Could not find routable point within a radius of 350 meters" (error 2010). Set `radiuses: [-1, -1]` (unlimited) or a large value (MEDIUM; confirm in ORS docs) and handle the error with the `countries_only` fallback.
- **Ferries/Channel**: Rotterdam to Leeds crosses the Channel or the North Sea; ORS may route via the Eurotunnel/ferry or fail with no route (no ferry in the HGV graph, or avoided). The spec (order 100003) expects `FERRY`; confirm what ORS returns before M5 starts, and have the `transitOverride` chips as the supported escape hatch.
- **HGV profile limits**: `driving-hgv` honours vehicle restrictions (height/weight/axle load) only when you pass `profile_params`; default is a generic truck. ADR tunnel restrictions are not modelled in full. The route is a plausible truck path, not a compliant one. UI must not imply that it is legal for the load.
- **Rate limits (hosted Standard plan, per official plans page, HIGH for numbers but check your dashboard)**: Directions 2,000/day and 40/min; Geocoding 1,000/day and 100/min. The 10 seeded orders are far below that, but a Playwright suite that runs the route check per test, CI runs, and the unit-test network calls burn the daily geocode quota quickly. Distance limit: 6,000 km per request for driving profiles.
- The free ORS plan is for non-commercial use; fine for the course prototype, note it in the README.
**Prevention:** GeoCache table with normalised key (lowercase, collapse whitespace, strip diacritics) and TTL; seed GeoCache and a `RouteCache` from recorded real responses for the 10 orders so demo and CI never touch the network; `ORS_MODE=recorded|live` mirrors `EXTRACTION_MODE`; 429 handling with a retry-after; explicit user-visible degraded mode "countries only, route not calculated".
**Phase:** M5.

### M-10: Prisma JSON, Dates and nulls
**What goes wrong:** Writing `null` to a `Json` column is a type error (`Prisma.JsonNull` vs `Prisma.DbNull`); `undefined` silently skips; Dates become strings in JSON columns; `Json` types are `JsonValue`, forcing casts everywhere and hiding schema drift; `Decimal` and `BigInt` throw on `JSON.stringify`.
**Prevention:** Parse every `Json` read through zod (`CmrFieldsSchema.parse(row.data)`) in one repository layer; store dates as ISO strings in JSON and as `DateTime` in columns; never put Date/Decimal into JSON; `toJsonSafe` from C6.
**Phase:** M1.

### M-11: Webhooks and API security
**What goes wrong:** User-supplied webhook URLs are an SSRF vector (`http://169.254.169.254`, `localhost`, internal Render hosts). HMAC verified with `===` (timing); no timestamp tolerance (replay); secret shown again later; the retry schedule duplicated in both `WebhookDelivery.nextAttemptAt` and pg-boss retry options so deliveries fire twice. Capture links printed on dock walls and posted publicly let anyone upload 40 MB items into a bytea table with no auth, filling a small Render disk. Unauthenticated tokens: the `/v/{token}` page shows consignee names and signature images to anyone holding a printed PDF.
**Prevention:** Only `https:` URLs, resolve DNS and block private/loopback/link-local ranges at send time (and in dev allow `localhost` by env flag); `crypto.timingSafeEqual`; 5-minute timestamp window documented; use pg-boss for scheduling and `WebhookDelivery` only as a log (one source of truth for retries); per-token and per-IP rate limits stored in Postgres (an in-memory limiter resets on deploy); per-token daily quota (e.g. 200 captures) and total storage alarm; the VIEW share scope returns a redacted view (no signature images, initials only) unless the viewer has a SIGN scope; short expiry on `VIEW` links.
**Phase:** M4 (capture links), M7 (webhooks, API), M8 (rate limits).

### M-12: Next.js 15/16 API drift and i18n routing
**What goes wrong:** Training-data patterns are stale: `params`/`searchParams`/`cookies()`/`headers()` are async; `middleware.ts` is renamed `proxy.ts` in Next 16; `next-intl` routing middleware can swallow `/api`, `/s/*`, `/v/*` or add `/en/` prefixes to token URLs that are printed as QR codes (QR codes must not break when a locale is added). Tailwind v4 config is CSS-first.
**Prevention:** At M0 pin versions and fetch current docs through Context7 for Next, next-intl, Tailwind, Prisma, Serwist and record them in STACK.md. Use locale routing **without prefix** (`localePrefix: 'never'`, locale from cookie/Accept-Language) so QR/share URLs stay stable. Exclude `api`, `_next`, static files and `/v` from the intl matcher. Add a CI check that fails if a printed-URL route gets a locale prefix.
**Phase:** M0.

---

## Minor Pitfalls

### m-1: i18n shortcuts and RTL of effort
All four languages from day 0: keys only, `en.json` complete, DE complete before M3 demo, NL/PL machine-translated then reviewed by a native team member; a script `pnpm i18n:check` fails on missing keys or on strings in JSX (eslint-plugin-i18next or `no-literal-string`). Untranslated reservations phrases (SPEC §10 step 4) are stored as EN + UI language; store a **phrase code** (`GOODS_LOADED_BY_SENDER`) rather than the text, so exports and webhooks are language independent. Plurals and date formats via next-intl, never string concatenation. Polish diacritics in PDF: S7.

### m-2: Signature capture
`signature_pad` on touch: set `touch-action: none` on the canvas, handle devicePixelRatio and resize/orientation change (clears the pad if you reset width), disable pull-to-refresh/scroll while drawing; ensure the "signed" image is not empty (count points, minimum stroke length) before enabling Save. Store PNG at modest size (e.g. 600x200) and sha256 it; add the signer's typed name and timestamp to the event, and never claim biometric/qualified signature. Test with gloves: strokes jitter; allow "Undo" and "Clear" at 48 px.

### m-3: Time and "Now" buttons
Times in box 3/24 are local time at the place. Store ISO with offset or `Europe/...` zone derived from the place's country; show local time in the UI; compute "median minutes to approval" (KPI) in UTC. Phones with wrong clocks: also store server receive time next to client time; flag > 10 min skew in the audit payload.

### m-4: CSV export
Prefix cells starting with `= + - @` (formula injection), UTF-8 BOM for Excel, semicolon vs comma by locale (DE/NL/PL Excel expects `;`): offer a delimiter toggle.

### m-5: Back-office login
`BACKOFFICE_USERS="alice:pw:clerk"` breaks on passwords containing `:` or `,`; hash at seed time (scrypt/argon2), cookie `HttpOnly; Secure; SameSite=Lax`, check `Origin` on POST routes, constant-time compare, login rate limit. Do not log passwords or API keys (pino redaction list).

### m-6: Leaflet in Next
`window is not defined` on SSR: load with `dynamic(() => import(...), { ssr: false })`; default marker icons break with bundlers (set icon URLs); OSM tile usage policy forbids heavy use and requires attribution: fine for demo, add attribution.

### m-7: QR codes
QR must encode a short URL with sufficient contrast and quiet zone; printed A4 sheets at least 6 cm square; test scanning from a monitor and from paper under poor light. Keep tokens URL-safe (base64url) and short enough for QR version <= 10.

### m-8: Playwright and camera
Use `page.setInputFiles` for file inputs; emulate geolocation and `offline` via context; run mobile viewport + WebKit project in CI to catch Safari-only bugs (Playwright WebKit is not iOS Safari, but catches many). Seed DB per run; mock OpenRouter at the HTTP boundary (not only `EXTRACTION_MODE=mock`) in at least one test so the real parser path is exercised.

### m-9: pino and secrets
Redact `authorization`, `x-api-key`, `OPENROUTER_API_KEY`, cookies. Never log base64 image bodies (a single log line of 2 MB breaks log viewers).

---

## Scope and Timeline Traps (2-week student prototype, ~9 milestones)

The "must" list in SPEC §4 contains about 60 requirement IDs, three full-stack products (Module A, Module B, route checker), a public API, a PWA with offline mode and four languages. That is roughly 1.5 to 2 working days per milestone. The traps below are what usually sinks this shape of project.

### T1: Mock mode hides the integration risk until the end
`EXTRACTION_MODE=mock` is the right call while there is no key, but the real model path (schema size, latency, provider quirks, signature detection) is the biggest unknown and is only exercised at the end.
**Prevention:** Make the mock return an **OpenRouter-shaped response** (including `tool_calls[0].function.arguments` as a JSON string) so the same parser, zod validation, repair, and post-processing run in both modes. Schedule a **half-day live spike the moment the key arrives** (3 fixtures, 1 and 2 pages, record tokens, wall time, provider, cost). Decide on schema flattening (C3) from that data. Until then, write a recorded-responses cache (`fixtures/openrouter/*.json`) so e2e and CI never need the key.
**Phase:** M2.

### T2: Synthetic fixtures are a time sink and a lie
`make-fixture-cmrs.ts` (handwriting fonts, noise, rotation, 5 variants x 10 orders) can eat two days and still yield documents that are far easier than real ones, so the "90 %/75 %" targets mean little.
**Prevention:** Time-box to half a day: one parameterised HTML/SVG template rendered to JPEG (Playwright screenshot is the fastest renderer), 3 orders x 5 variants first. Add the ≥ 6 real phone photos of printed fixtures early (M3), including glare, shadow, 20 degree skew, and a folded page. Report eval numbers with the caveat "synthetic data" in `docs/PROGRESS.md`. Do not build a perspective-crop feature (marked Could).

### T3: Everything in "must" gets half-built
**Prevention:** Build vertical slices in this order of demo value: (1) Module B happy path end to end with mock (upload, extract, validate, match, auto-approve, inbox row), (2) hash chain + `/verify` + tamper script (cheap, demo-critical), (3) route checker rule engine with recorded routes (before live ORS), (4) Module A guided flow with PDF, (5) API list/get/approve + one webhook event, (6) the rest. Maintain a "demo-cut" list in PROGRESS.md: items that will be dropped first (suggested: QR capture sheet printing polish, KPI median calculations beyond a simple query, CSV export, FR/RO keys, perspective crop, live viewfinder, Background Sync, OpenAPI polish, Leaflet map polish).

### T4: Late i18n, late PWA, late deploy
Retrofitting next-intl and offline behaviour across ~25 screens in M8 doubles their cost. **Prevention:** the i18n lint rule from M0; service worker + install test on a real phone in M0/M3; Render deploy in M0 (walking skeleton) and every milestone merges to a deployed preview. M8 should be polish and testing, not first-time work.

### T5: Pure core first, but pure core not integrated
The route engine and hash chain are pure (good), but if the first integration happens in M5/M6 the shape mismatches. **Prevention:** in M1 write one trivial caller for each (a script that appends 3 events and verifies; a script that prints the verdict table for the 10 orders from recorded geometry).

### T6: PDF layout
Drawing an IRU-2007-like 24-box grid in pdf-lib with wrapping, multilingual labels, signature images, footer and QR is a 1.5 day task by itself. **Prevention:** start from a fixed coordinate table (JSON of box rectangles), wrap text with a helper using `font.widthOfTextAtSize`, embed a TTF (S7), cap overflow with "(continued on attachment)" page, snapshot-test the PDF to PNG once and eyeball. The cover page for paper records (FR-P-02) is simpler: do it first.

### T7: Demo-day environment
Demo depends on: OpenRouter credit, ORS quota, Render instance awake, camera permissions, mobile signal. **Prevention:** `pnpm demo:reset` (drop, migrate, seed, warm GeoCache and RouteCache), `/api/health` page with credit/quota/worker checks, a recorded fallback video of the happy path, two phones (one iOS, one Android) both pre-tested on venue Wi-Fi and on mobile data, the demo script's 100006 date logic checked on the actual demo day (today's date relative to 2026-11-02 and 2026-11-16 seeds).

---

## Phase-Specific Warnings

| Phase | Topic | Likely Pitfall | Mitigation |
|-------|-------|----------------|------------|
| M0 | Versions | Prisma 7, Next 16, Serwist, pg-boss majors differ from training data (S6, S8, S9, M-12) | Pin and record versions via Context7 docs lookups; spike a PWA offline test and a Render deploy |
| M0 | Env | Wrong OpenRouter slug (S1); worker double start (M-7) | Boot check against `/models`; `globalThis` singleton |
| M0 | Deploy | Free tier sleep/expiry, 512 MB OOM (M-6) | Paid Starter web + Postgres, health check, skeleton deploy |
| M1 | Audit chain | Round-trip hash mismatch (C6), append race (C7), empty-chain lock hole | JCS + stored canonical string, parent-row lock, DB round-trip tests, 20-way concurrency test |
| M1 | Triggers | Bypass by owner, tooling blocked, no TRUNCATE guard (C8) | Two DB roles, truncate trigger, reset-by-recreate strategy, tamper script with `DISABLE TRIGGER` |
| M1 | Privacy | PII inside immutable log (C9) | Pseudonymous `actorRef` in chain |
| M1 | Rules | Date/timezone, unknown country, fail-open (C11) | Date strings, `UNKNOWN_COUNTRY`, zod-validated data files, boundary tests for 2026-11-02 |
| M1 | Legal | Overclaiming (C10, S5, S10) | Single label module; forbidden-phrase test |
| M2 | Extraction | Hallucinated fields, overconfident scores, huge schema (C1, C2, C3) | Flat wire schema, evidence for key fields, independent approval signals, negative fixtures |
| M2 | OpenRouter | Soft `tools`, fallback providers, retention, 402/429 (C4) | `require_parameters`, `zdr`, `data_collection: deny`, log actual provider, error classes |
| M2 | Upload | Duplicates on retry (C12); body limits; image mutation (S2, M-6) | `clientCaptureId` idempotency, per-page upload, store original bytes untouched |
| M3 | Mobile | Canvas limits, EXIF double rotation, tab discard, blur threshold (M-3, S3) | Decode path + black-frame check, persisted wizard state, calibrated thresholds, skip viewfinder |
| M3 | Offline | iOS eviction, no Background Sync, stale SW (M-4, M-5) | App-level queue, queue age warnings, NetworkFirst nav, no API caching |
| M3 | UX risk | Driver self-confirms POD (C5) | Box 24 crop on screen, per-field acknowledgement, sampled audits |
| M4 | Back office | Blob loading in lists, CSV injection, login parsing (M-6, m-4, m-5) | Never include `Blob.data`; escape cells; hashed users |
| M5 | Route | `ISO_A2` -99, multipart bbox, generalised borders, false ferries, ORS snapping, quotas (M-8, M-9) | `ISO_A2_EH`, per-part bbox, nearest-polygon tolerance, waycategory ferry, `radiuses`, recorded routes |
| M6 | PDF | WinAnsi crash on Polish (S7), layout time sink (T6) | Embed TTF via fontkit; coordinate table; cover page first |
| M6 | Signing | Pad bugs on touch (m-2); legal label (C10) | `touch-action: none`, DPR handling; "eCMR-ready" only |
| M7 | Webhooks | SSRF, replay, double retry source (M-11) | URL allowlist rules, timestamp window, pg-boss as the only scheduler |
| M7 | API docs | OpenAPI text claims compliance (C10) | Review all descriptions with the forbidden-phrase test |
| M8 | Hardening | Everything first-time (T4); rate limiting in memory (M-11); eval overfitting (T2) | Move PWA/i18n/deploy earlier; Postgres-based limits; real-photo set; honest eval notes |

### Phases likely to need deeper research when planned
- **M2 (extraction):** needs the live spike results (latency, tokens, provider, signature accuracy) before finalising schema and thresholds. Research flag: HIGH.
- **M3 (mobile capture/offline):** needs real-device testing on at least one iPhone and one Android 8-10 class device; behaviour of iOS Safari versions is the least documented area. Research flag: HIGH.
- **M5 (route checker):** ORS behaviour for ferry/Channel routes and `waycategory` values must be checked against live responses; legal wording of R3/R4. Research flag: MEDIUM.
- **M0 (PWA tooling):** Serwist + Next 16 + Turbopack compatibility. Research flag: MEDIUM.
- M1, M4, M6, M7: standard patterns, unlikely to need separate research beyond the pitfalls above.

---

## Confidence Assessment

| Area | Confidence | Notes |
|------|------------|-------|
| OpenRouter behaviour (slug, provider routing, ZDR) | HIGH | Fetched from OpenRouter docs and model page; behaviour of forced tool choice per upstream provider is untested (LOW) |
| LLM extraction failure modes (hallucination, calibration, token cost) | MEDIUM | Well-known patterns; project-specific numbers must come from the live spike |
| iOS Safari / PWA / IndexedDB / Background Sync | MEDIUM | Sources are community trackers and WebKit forum threads, undated; confirm on real devices |
| Legal facts (Serbia 2026-11-02, eFTI 2027-07-09) | HIGH | UN notification CN.294.2026; Commission eFTI page and several secondary sources |
| Legal facts (Belgium status, 2026 accessions, Directive 2020/1057 reading) | MEDIUM / LOW | Secondary sources only; verify on UNTC and EUR-Lex |
| Natural Earth and ORS pitfalls | MEDIUM | ISO_A2_EH confirmed; generalisation, snapping and ferry behaviours from domain knowledge, to be verified in M5 spikes |
| Audit chain / Postgres / Prisma pitfalls | HIGH | Standard database semantics; Prisma 7 changes confirmed from the official guide |
| Next.js / pg-boss / Render | MEDIUM | Render free-tier and Next.js `register` behaviour confirmed; body-size limit details and pg-boss API of the current major need a check at M0 |
| Scope/timeline traps | MEDIUM | Judgement from the SPEC's size, not measured |

## Sources

- OpenRouter model page `anthropic/claude-sonnet-5.5` (slug, supported parameters): https://openrouter.ai/anthropic/claude-sonnet-5.5 (HIGH)
- OpenRouter provider routing (`require_parameters`, `allow_fallbacks`, `data_collection`, `zdr`): https://openrouter.ai/docs/features/provider-routing (HIGH)
- OpenRouter ZDR guide (Anthropic first-party endpoints removed under ZDR, Vertex Safety Retention, CSAM screening from 2026-10-27): https://openrouter.ai/docs/guides/features/zdr (HIGH)
- OpenRouter tool calling (`tool_choice` forcing, `parallel_tool_calls`): https://openrouter.ai/docs/guides/features/tool-calling (HIGH for the facts stated; per-provider behaviour undocumented)
- UN depositary notification CN.294.2026 (Serbia accession, in force 2026-11-02): https://treaties.un.org/doc/Publication/CN/2026/CN.294.2026-Eng.pdf (HIGH)
- Dutch treaty database entry for the e-CMR Protocol: https://treatydatabase.overheid.nl/en/Treaty/Details/011748_w (MEDIUM)
- Belgium status, trade sources: https://www.fieldeas.com/en/ecmr-protocol-spain-other-countries/ , https://www.transfollow.com/ratification-ecmr-protocol-eu/ (LOW/MEDIUM)
- eFTI Regulation implementation, European Commission: https://transport.ec.europa.eu/transport-themes/logistics-and-multimodal-transport/efti-regulation_en (HIGH for 2027 milestone; act numbers vary across sources)
- Directive (EU) 2020/1057 context, Commission posting-of-drivers enforcement guidance: https://transport.ec.europa.eu/system/files/2023-12/TRACE_II_Posting_of_Drivers_Enforcement_Guidance.pdf (MEDIUM)
- Natural Earth admin-0 and `ISO_A2_EH` guidance: https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-0-countries/ , https://data.source.coop/portolan/portolan-pipeline/portolan-reference/main/reference/natural-earth-countries/README.md (MEDIUM)
- OpenRouteService plans and quotas: https://openrouteservice.org/plans/ ; API restrictions: https://openrouteservice.org/?p=1014 (HIGH for quotas)
- Render free tier behaviour: https://render.com/docs/free (HIGH)
- Next.js instrumentation `register` running more than once: https://github.com/vercel/next.js/issues/51450 , https://github.com/vercel/next.js/issues/77715 , https://nextjs.org/docs/app/guides/instrumentation (MEDIUM)
- Prisma 7 upgrade guide: https://www.prisma.io/docs/orm/more/upgrade-guides/upgrading-to-prisma-7 (HIGH)
- pg-boss releases: https://www.github.com/timgit/pg-boss/releases (MEDIUM; confirm current major)
- Serwist Turbopack docs: https://serwist.pages.dev/docs/next/turbo (MEDIUM)
- pdf-lib WinAnsi encoding error: https://github.com/Hopding/pdf-lib/issues/1152 (HIGH)
- WebKit ITP storage eviction and home-screen exemption: https://developer.apple.com/forums/thread/710157 , https://bugs.webkit.org/show_bug.cgi?id=237350 (MEDIUM)
- iOS PWA compatibility (Background Sync not supported): https://firt.dev/notes/pwa-ios/ , https://www.magicbell.com/blog/pwa-ios-limitations-safari-support-complete-guide (MEDIUM, undated)
- Project documents: `docs/SPEC.md` v1.0, `.planning/PROJECT.md`, `CLAUDE.md`
