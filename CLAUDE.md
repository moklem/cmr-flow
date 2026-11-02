# CLAUDE.md: CMR Digitalization App (student prototype for DSV)

## What this project is
A working prototype of a **mobile web app plus back-office API** that turns road-freight CMR consignment notes into checked, searchable records the moment DSV first handles them. The goal is **less back-office work**: today staff scan, type and archive paper CMRs by hand.

- **Module A: Create.** A digital CMR is pre-filled from a DSV order, completed and signed on the phone at pickup, shared by QR code, email or print, and signed by the consignee at delivery.
- **Module B: Digitize** (the main scenario). A photo of a paper CMR is read by a vision AI model, validated, matched to the DSV order and flagged. **The key document is the signed CMR after delivery (proof of delivery, box 24)**, which triggers invoicing and subcontractor payment.
- **Route checker.** It says whether a trip can run on the digital CMR alone or needs a paper print. It works from a real truck route, the countries crossed and a dated rules data file.
- **Back office.** A review queue, auto-approval, edits with an audit trail and a CSV export.
- **API.** REST plus signed webhooks so DSV's systems can pull records and receive events.

Context: DSV (Danish logistics group) runs an asset-light road model. Transport is driven by **subcontracted hauliers**, so the person holding the phone is usually **not a DSV employee**. DSV also runs warehouses and a European terminal network. DSV currently uses no eCMR provider.

**The full requirements are in `docs/SPEC.md`. Read it before starting any milestone.** Requirement IDs (FR-B-03 etc.) are referenced in commits and tests.

## Fixed decisions (do not change without asking)
- **Stack.** Next.js (App Router) with TypeScript (strict), Tailwind CSS, installable PWA. API routes live in the same app.
- **Data.** PostgreSQL with Prisma, and a pg-boss job queue on the same database. Files are stored in Postgres (`bytea`) behind a `Storage` interface so they can move to S3 later.
- **Extraction.** A vision model via **OpenRouter** (OpenAI-compatible chat completions API, `OPENROUTER_API_KEY`) with structured output via a tool call. The model is **chosen by the user in env `EXTRACTION_MODEL`** (any OpenRouter vision-capable slug; OpenRouter uses dotted versions, e.g. `anthropic/claude-sonnet-5.5`; the example default `anthropic/claude-sonnet-5` is only a placeholder). The client is capability-driven: `EXTRACTION_TOOL_CHOICE=forced|auto` (some models reject a forced tool call; in `auto` mode instruct, zod-validate and retry once), a boot-time check against OpenRouter's `/models/{slug}/endpoints`, and a flat wire schema mapped to SPEC §8. Changed from direct Anthropic API on 2026-11-02 at the user's request: no Anthropic key available. Keep the client behind an `ExtractionClient` interface with a mock mode (`EXTRACTION_MODE=mock`).
- **Routing.** OpenRouteService (`driving-hgv`) for geocoding and route geometry. Countries crossed come from Natural Earth admin-0 polygons and Turf.js point-in-polygon.
- **Libraries.** pdf-lib (PDF), qrcode, signature_pad, next-intl (EN, DE, NL, PL), Vitest (unit), Playwright (e2e).
- **Hosting.** Render web service plus Render PostgreSQL, Frankfurt region (EU). `render.yaml` blueprint.
- **Package manager.** pnpm. Docker Compose for local Postgres.
- **Version pins (2026-11-02).** Node 24, TypeScript ~5.9.3, Prisma 7.10.1 (not the 8.x RC), pg-boss 12.x, zod 4.x, Next 16.x. See `docs/SPEC.md` §24 for amendments from research (audit-chain locking, mutation kernel, extra columns, added requirements G1-G7).

## Principles
1. **Usability over identity.** Field users (drivers, dock staff) get **no login and no install**. They open a link or scan a QR code. Paper has no identity check either. We record *who said they were whom* (typed name, device ID, time), not verified identity.
2. **Integrity over identity.** The original image (the exact bytes received from the client, hashed on receipt) is never altered; derived copies are separate files. Every change creates a new version. The audit log is append-only and **hash-chained**.
3. **AI is not trusted blindly.** Every extracted field carries a confidence score. Results are validated by rules and against DSV orders, and a human confirms key fields. Never invent a value: unreadable means `null` with low confidence.
4. **Rules are data.** e-CMR party lists, EU members and route rules live in `data/*.json` with `checkedOn` dates and sources. Do not hard-code countries in logic.
5. **Be honest about legal status.** Call a scanned paper CMR a **"verified digital copy"**. Call the Module A output a **"digital CMR (eCMR-ready)"**. Never label anything a legally equivalent eCMR or a certified eFTI platform. Route checker output is **advisory**.
6. **Mobile-first, harsh conditions.** Old Android and iOS Safari, sunlight, gloves, bad signal. Touch targets ≥ 48 px, high contrast, offline capture queue.
7. **No real personal data in the repo.** Fixtures and seeds use invented companies, people and plates.

## Domain cheat-sheet
- A CMR has 24 boxes (IRU 2007 model). **Box numbers differ between form layouts** (IRU 2007 vs. the older 24-box template, where reservations are box 18, not box 8). Internally, map fields **by meaning and Convention article**, not by printed number. See SPEC §8.
- Key boxes for the back office:
  - 1 sender, 2 consignee, 3 taking over (place, date, times), 4 place of delivery
  - 8 carrier's reservations
  - 10–15 goods (packages, weight, ADR)
  - 18 plates, customs numbers and the DSV order ref
  - 22 / 23 sender and carrier signatures
  - **24 consignee receipt: signature, stamp, place, date, times and reservations = proof of delivery**
- The e-CMR Protocol has 42 parties as of 2026-10-30. **Belgium has only signed**, so it is not a party. Serbia is in force from **2026-11-02**. The route checker must evaluate against the **transport date**.
- eFTI: from 2027-07-09, EU authorities must accept freight data from **certified** eFTI platforms. We are not one.

## Commands (create these in M0)
```
pnpm dev            # Next.js dev server
pnpm db:up          # docker compose up -d postgres
pnpm db:migrate     # prisma migrate dev
pnpm db:seed        # seed orders, API key, back-office users
pnpm test           # vitest
pnpm test:e2e       # playwright
pnpm eval:extract   # run extraction on fixtures and print field accuracy
pnpm lint && pnpm typecheck
```

## Working agreements for Claude Code
- Work milestone by milestone (SPEC §22). Finish each with passing tests and a short note in `docs/PROGRESS.md`.
- Write the route rule engine and the hash chain as **pure, unit-tested functions** before any UI.
- Keep secrets in `.env` (gitignored) and keep `.env.example` up to date.
- Validate all API input with zod. Generate the OpenAPI document from the zod schemas.
- All UI strings go through next-intl. No hard-coded English in components.
- If a requirement is unclear or conflicts with these principles, stop and ask. Don't guess silently.
- After a decision changes, update `docs/SPEC.md` (and this file if it is a fixed decision).
