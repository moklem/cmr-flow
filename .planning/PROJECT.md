# CMR Flow: CMR Digitalization App (student prototype for DSV)

## What This Is

A working prototype of a mobile web app plus back-office API that turns road-freight CMR consignment notes into checked, searchable records the moment DSV first handles them. Module A creates a digital CMR (eCMR-ready) from a DSV order. Module B reads a photo of a paper CMR with a vision AI model, validates it, matches it to the DSV order and flags problems. A route checker says whether a trip can run on the digital CMR alone. A back office handles review (automatic approval at an order match of at least 80 %, a clerk for the rest), edits and export, and a REST API with signed webhooks connects DSV's systems.

It is built by the project team "Efficient Documentation Handling" (TIDE course, University of Antwerp) for case company DSV (Danish logistics group, asset-light road model with subcontracted hauliers). The person holding the phone is usually a subcontracted driver, not a DSV employee. The full requirements live in `docs/SPEC.md`.

## Core Value

A signed paper or digital CMR after delivery (proof of delivery, box 24) becomes a checked, order-matched digital record within a minute of DSV first touching it, with no manual typing in the back office.

## Requirements

### Validated

- Validated in Phase 1 (Kernel and Module B walking skeleton, deployed at https://cmr-flow.onrender.com): scaffold, mutation kernel, hash-chained audit with DB immutability triggers and the verify page, data files and seed, extraction pipeline in mock mode, field capture flow (click-through screens, quality gate, driver confirmation, driver contact), order matching and flags, always-human approval in the back office, deployment to Render Frankfurt. See `REQUIREMENTS.md` (40 Phase 1 requirements) and `docs/SPEC.md` amendments 24.4 to 24.10. Not yet exercised: the live OpenRouter model, real-device matrix, threshold calibration (Phase 4).

### Active

Requirement IDs refer to `docs/SPEC.md` (single source of truth); detailed REQ-IDs are defined in `REQUIREMENTS.md`.

- [x] **Scaffold (M0):** Next.js + TypeScript strict + Tailwind PWA, Prisma/PostgreSQL, pg-boss, next-intl (EN/DE/NL/PL), Vitest, Playwright, CI, `render.yaml`, `.env.example`
- [x] **Core domain (M1):** Prisma schema with immutability triggers, CMR zod schema (§8), canonical JSON + hash-chained audit (FR-T-01..06), data files, route rules engine as pure tested function, 10 seeded orders
- [x] **Module B backend (M2):** upload endpoint, Postgres blob storage, extraction worker with mock mode, validation, order matching, flags, approval in the back office by a clerk or, from 2026-12-01, automatically at a match of at least 0.80 (SPEC 24.15) (FR-B-09..15, 20, 21)
- [x] **Module B frontend (M3):** capture, client-side quality checks and preprocessing, offline queue, per-photo check, pages and signature screen, receipt, driver contact (FR-B-01..08, 16..19)
- [ ] **Back office (M4):** login, inbox, detail with versions and audit, approve/reject, orders, capture QR codes, KPIs, CSV export (FR-O-01..07)
- [ ] **Route checker (M5):** ORS geocode and HGV route, Natural Earth countries crossed, overrides, map, verdict banner (FR-R-01..07)
- [ ] **Module A (M6):** pre-fill from order, driver link, paper grid, guided pickup, signatures, issue, PDF, QR, email, print, delivery signing (FR-A-01..08, FR-P-01..02)
- [ ] **API (M7):** v1 endpoints, API keys, signed webhooks with retries, OpenAPI docs (FR-API-01..05)
- [ ] **Hardening (M8):** PWA/offline polish, i18n completion, security headers, rate limits, fixtures and extraction eval, e2e suite, Render deploy (Frankfurt), demo reset script (NFR-01..09)

### Out of Scope

- Integration with DSV's real TMS — prototype uses seeded mock orders
- Qualified or advanced e-signatures — typed name plus drawn signature only; legal status is stated honestly
- eFTI platform connection or certification — we are not a certified eFTI platform
- Native app / in-app printer discovery — browsers do not allow it; OS print dialog is used
- DSV single sign-on — back office uses env-defined users
- Successive-carrier hand-over flow (box 7) — field exists, no dedicated UI
- Instruction changes under Art. 12 — outside prototype scope
- Login or identity verification for field users — usability over identity (principle 1)
- Course report and business case (USP, costs, rollout) — written separately by the team; this project is the prototype only
- Claiming legal eCMR equivalence or eFTI certification anywhere in UI or API docs

## Context

- **Business:** Paper CMRs travel in truck cabs and end in DSV's back office where staff scan, classify, type and archive them by hand. The most valuable document is the signed CMR after delivery (POD): it triggers invoicing, subcontractor payment and claim defence. DSV currently uses no eCMR provider.
- **Legal/regulatory:** CMR Convention (24 boxes, IRU 2007 model; box numbers differ between layouts, so fields are mapped by meaning and article). e-CMR Protocol has 42 parties as of 2026-10-30; Belgium has only signed; Serbia is in force from 2026-11-02, so the route checker must evaluate against the transport date. eFTI: from 2027-07-09 EU authorities must accept data from certified platforms. Route checker output is advisory.
- **Users:** subcontracted drivers (own, often old phones; gloves, sunlight, weak signal; may not speak EN/DE), DSV dock staff, sender/consignee staff using the driver's phone or a scoped link, back-office clerks and admins, DSV IT via API key.
- **Course context:** University of Antwerp TIDE course (Transport Innovation, Digitalisation and Entrepreneurship). Background material in `Extra Info/` (kickoff, design thinking session, carrier pain-point briefing, CMR process explainer), earlier process maps `cmr-process*.html`, and the technical solution definition PDF.
- **Existing assets:** `docs/SPEC.md` v1.0, `CLAUDE.md`, `data/ecmr-parties.json` (provided, to be verified against UN Treaty Collection before demo). No code yet (greenfield).
- **Demo:** 10-minute script in SPEC §21: scan POD → driver confirms readable and signed → Needs review → clerk approves; POD with reservations → review; Module A for orders 100001 (red) and 100002 (green) through delivery; API + webhook + `/verify` + tamper demo; KPIs.
- **Accounts available:** OpenRouteService key and Render account. No Anthropic key: extraction uses OpenRouter (key supplied by the user later), so development runs in `EXTRACTION_MODE=mock` first.

## Constraints

- **Timeline**: Demo-ready within about 2 weeks of 2026-11-02 — drives vertical slices, mock extraction mode, and ruthless ordering of "must" before "should"
- **Tech stack**: Next.js App Router + TypeScript strict + Tailwind PWA; PostgreSQL + Prisma + pg-boss; pdf-lib, qrcode, signature_pad, next-intl, Vitest, Playwright; pnpm; Docker Compose for local Postgres — fixed decisions in CLAUDE.md
- **Extraction**: vision model via OpenRouter (OpenAI-compatible API) with a tool call; the user picks the model in `EXTRACTION_MODEL`; client is capability-driven (`EXTRACTION_TOOL_CHOICE=forced|auto`) because some models reject a forced tool call; no direct Anthropic key — user decision 2026-11-02
- **Routing**: OpenRouteService `driving-hgv`; countries from bundled Natural Earth polygons + Turf point-in-polygon
- **Hosting**: Render web service + Render PostgreSQL, Frankfurt (EU), `render.yaml` blueprint
- **Data/privacy**: no real personal data in repo; fixtures use invented companies, people and plates; EU hosting; geo only with consent
- **Integrity**: original images never altered; every change is a new version; audit log append-only and hash-chained, enforced by DB triggers
- **Usability**: field users get no login and no install; touch targets ≥ 48 px, base font 18 px, offline capture queue, iOS Safari 16+ and Chrome Android ≥ 2021
- **Honesty**: scanned paper CMR = "verified digital copy"; Module A output = "digital CMR (eCMR-ready)"; never "legally equivalent eCMR" or "certified eFTI"; no DSV logo or branding
- **Rules as data**: e-CMR parties, EU members and route rules in `data/*.json` with `checkedOn` dates and sources; no hard-coded countries in logic
- **Process**: pure, unit-tested functions for route rules engine and hash chain before any UI; zod validation on all API input; all UI strings via next-intl

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Next.js + Prisma/PostgreSQL + pg-boss in one app | One deployable unit, queue on same DB, simple Render hosting | — Pending |
| Files stored in Postgres (`bytea`) behind `Storage` interface | Simplicity for prototype; S3 swap later | — Pending |
| Extraction through OpenRouter, not direct Anthropic API | User has an OpenRouter key and no Anthropic key; OpenAI-compatible tool calling works for forced structured output | — Pending |
| `EXTRACTION_MODE=mock` reads fixture `*.expected.json` | Build and test the whole Module B pipeline without an API key or cost | — Pending |
| AI output not trusted blindly: per-field confidence, rule validation, order matching, human confirm | Principle 3; `null` beats a guess | — Pending |
| Full SPEC scope in ~2 weeks | User chose full scope; vertical slices and mock modes protect the deadline | — Pending |
| Rules and e-CMR party list are data files with `checkedOn` | Law changes (e.g. Serbia 2026-11-02); route checker evaluates by transport date | — Pending |
| Course report out of scope for this project | Written separately by the team | — Pending |
| Hash-chained audit trail + DB triggers rejecting UPDATE/DELETE | Integrity over identity; tamper demo | — Pending |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd:complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-11-10 after Phase 1 completion*
