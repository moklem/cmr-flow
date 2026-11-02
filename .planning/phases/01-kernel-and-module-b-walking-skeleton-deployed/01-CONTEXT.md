# Phase 1: Kernel and Module B walking skeleton (deployed) - Context

**Gathered:** 2026-11-02
**Status:** Ready for planning

<domain>
## Phase Boundary

A driver, dock worker or consignee staff member photographs a signed paper CMR on a phone without logging in. The app extracts it (mock mode), validates, matches it to a seeded DSV order, flags it and auto-approves or routes it to review. DSV staff see the record in a minimal back office. Everything runs on one mutation kernel with a hash-chained audit log and is deployed on Render (Frankfurt). Scope is fixed by ROADMAP.md Phase 1 (40 requirements: FND-01..09, FR-T-01..06, FR-B-01..11/13..20, FR-O-01..03, FR-X-03/04/06). Route checker, API/webhook dispatch, Module A and live-model tuning belong to later phases.

</domain>

<decisions>
## Implementation Decisions

### Extraction model and tool choice (D1, D2, D7)
- **D-01:** The user will use a **free OpenRouter model** (prototype). Phase 1 stays in `EXTRACTION_MODE=mock`; the live client is built capability-driven (`EXTRACTION_TOOL_CHOICE=forced|auto`) with a boot-time check against `/models/{slug}/endpoints` that rejects slugs without image input. The user picks and pastes a `:free` vision slug into env at Phase 4 when the key exists; Claude does not hard-code one.
- **D-02:** Because free models rarely support forced tool calls, `.env.example` defaults to `EXTRACTION_TOOL_CHOICE=auto` (instruct, zod-validate, one retry). Slugs use OpenRouter dotted versions; never the `~...-latest` alias. Non-strict tool schema from `z.toJSONSchema()` (flat wire schema mapped to SPEC §8).
- **D-03:** Document in `docs/PRIVACY.md` / `.env.example` that free OpenRouter endpoints may log prompts and are rate-limited (about 20 req/min, about 50/day without credit); only invented fixtures may be sent to them.
- **D-04:** On a tool call that fails zod validation: **salvage valid fields**, null the rest. Salvaged records get flag `EXTRACTION_PARTIAL`, confidence capped (<= 0.5), and are **never auto-approved**. A completely unusable output (after one retry) becomes `EXTRACTION_FAILED` (block).
- **D-05:** Mock mode picks the fixture response by a **filename / scenario header** (test hook). It is read **only when `EXTRACTION_MODE=mock`**; ignored in live mode. An unknown scenario returns a generic needs-review sample. The hosted demo runs mock via env; there is no scenario picker UI in the capture flow.

### Hosting, cost and dev setup (D4, D13)
- **D-06:** Deploy to **Render Free web service + free Postgres with a keep-alive ping** (user decision, matches SPEC §24.3). Mitigate the known risks in code: web service sleeps after 15 min (worker stops, so the stuck-`PROCESSING` sweeper must re-enqueue), free Postgres expires after 30 days (recreate before the demo; demo reset script), SMTP is blocked.
- **D-07:** Email goes through a `Mailer` interface: **Resend over HTTPS** in production with a **log-to-console fallback** locally. Real sending is only needed from Phase 3.
- **D-08:** Stay in the current long repo path and **enable Windows long paths** (`LongPathsEnabled` + `git config core.longpaths true`) before `pnpm install`. Add `.gitattributes` with `eol=lf`. Use cross-platform scripts (no `FOO=bar cmd`, no `rm -rf`). If a tooling failure traces back to the path, that is the cue to move to a short path.
- **D-09:** Deploy **once the capture-to-review path works**, near the end of Phase 1 (render.yaml, `prisma migrate deploy` as preDeploy, seed, demo reset, keep-alive), in mock mode. Local Docker Postgres (host port 5433 if 5432 is taken) until then.

### Integrity: originals, audit, PII (D3, D5, D10)
- **D-10:** Originals are the **exact bytes received**, sha256 computed on receipt, stored untouched in `bytea` behind `Storage`. The server only validates (magic bytes, size, `sharp` metadata). Rotated/normalised/model-input copies are separate derived `FileRef`s.
- **D-11:** The immutable chain holds a **pseudonymous `actorRef` + role only**; readable name and `deviceId` live in a mutable `ActorProfile` table that can be redacted. The verify page resolves the name by lookup.
- **D-12:** Wording is **"tamper-evident"** with a published head hash. No external anchoring in Phase 1. Verify page text: "Integrity check passed: this record has not changed since it was received". All status strings come from one `legalLabels` module with a forbidden-phrase test.
- **D-13:** `mutate()` serialises writers with **`SELECT ... FOR UPDATE` on the `CmrRecord` row** (not on the last event); app-generated millisecond ISO `at` stored verbatim and hashed; one canonical (RFC 8785) hash object; plain JSON only in `payload`. Backed by the 20-way concurrency test and the DB round-trip hash test.

### Auto-approval and confirm UX
- **D-14:** Auto-approval (when `AUTO_APPROVE=true`) requires an **exact `dsvOrderRef` match** plus validators, order comparison and box-24 evidence. A scored-only MATCHED (no printed ref) **never** auto-approves; model confidence alone never approves; `POD_SIGNATURE_DISPUTED` never auto-approves.
- **D-15:** The confirm screen shows the **full page, zoomable**, with the explicit box-24 acknowledgement next to it. **No box-24 crop / bbox** in Phase 1.
- **D-16:** **No sampling of auto-approved records into review in Phase 1** (keeps the demo path simple; add later).
- **D-17:** Mock fixture scenarios required for demo and tests: (a) clean signed POD with exact order ref -> auto-approved; (b) POD with reservations / `DATA_MISMATCH` -> needs review with amber fields; (c) unsigned box 24 (`POD_INCOMPLETE` blocking hint) and a non-CMR photo (`NOT_A_CMR`); (d) duplicate (sha256 / order + moment) and unmatched order (`ORDER_UNMATCHED`).

### Claude's Discretion
- Exact file/module layout, queue job names beyond those in FND-04, and the scenario-header name/format for mock mode.
- D6 (Prisma pin 7.10.1), D8 (data-model additions), D9 (webhook retry schedule), D11 (office-only CMR creation) and D12 (minor tech picks) were not discussed; follow the research SUMMARY and SPEC §24 defaults.
- Back-office layout details, seed user names, i18n scope in Phase 1 (EN and DE keys at minimum; all strings via next-intl).

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Requirements and scope
- `docs/SPEC.md` — full requirements; §8 field model, §9 Module B (FR-B-*), §9.6 flags and auto-approval, §19 seeded orders, §24 amendments and decisions
- `.planning/ROADMAP.md` — Phase 1 goal and success criteria
- `.planning/REQUIREMENTS.md` — Phase 1 requirement checklist and traceability
- `.planning/PROJECT.md` — core value, constraints, key decisions
- `CLAUDE.md` — fixed stack decisions, principles, working agreements

### Research
- `.planning/research/SUMMARY.md` — decisions D1-D13 and rationale
- `.planning/research/STACK.md` — version pins, Prisma 7 specifics, pg-boss/instrumentation, OpenRouter notes, offline/PWA and Windows gotchas
- `.planning/research/ARCHITECTURE.md` — mutation kernel and architecture notes
- `.planning/research/PITFALLS.md` — known pitfalls
- `.planning/research/FEATURES.md` — feature research (G-items)

### Data
- `data/ecmr-parties.json` — e-CMR party list with `checkedOn` and sources

</canonical_refs>

<code_context>
## Existing Code Insights

No application code exists yet (greenfield); the repo contains only docs, planning artifacts and `data/ecmr-parties.json`.

### Reusable Assets
- `data/ecmr-parties.json`: starting point for the rules-as-data files (FND-05).
- `docs/SPEC.md`: seeded order table (§19) and field model (§8) drive seed and fixtures.

### Established Patterns
- Rules and countries live in `data/*.json` with `checkedOn`; no hard-coded countries.
- A single mutation kernel is the only writer of versions, audit events, projections, webhook rows and jobs.

### Integration Points
- Greenfield: the M0 scaffold creates everything (Next.js app, Prisma schema + hand-edited immutability triggers, pg-boss via `instrumentation.ts`).

</code_context>

<specifics>
## Specific Ideas

- The user wants a free OpenRouter model for the prototype and accepts Render Free with keep-alive. Prioritise zero-cost operation, and mitigate the resulting risks in code (sweeper, reset script).

</specifics>

<deferred>
## Deferred Ideas

- Box-24 crop via model-returned bbox (cropped acknowledgement on the confirm screen)
- Sampling about 10% of auto-approved records into review
- External anchoring of the audit head hash
- Scenario picker UI for demo day in the capture flow

These are refinements deferred out of Phase 1, not new capabilities.

</deferred>

---

*Phase: 01-Kernel and Module B walking skeleton (deployed)*
*Context gathered: 2026-11-02*
