---
quick_id: 261202-pit
slug: pitch-air-distillations-demo
date: 2026-12-02
---

# Quick task 261202-pit: Pitch demo delivery (A.I.R. Distillations to Sarajevo), forced mock extraction, load test

User decisions 2026-12-02: real names are committed (pitch exception to principle 7); the inbox is empty before the
pitch; the audience scans the capture-link QR (match by document, so the first record can be approved automatically);
the duplicate flag stays as is (first record approved, later ones flagged DUPLICATE_SUSPECTED).

## Tasks

1. Order DSV-RD-2026-100011 (`prisma/seed-data/pitch-orders.ts`, seeded next to the ten SPEC 19 orders): sender A.I.R. Distillations
   (Antwerpen, BE), consignee an invented Bosnian restaurant (Sarajevo, BA), carrier Moritz GmbH & Co. KG, 10 crates.
2. Mock-only `MOCK_FORCE_SCENARIO`: every upload in mock mode returns the scenario `pitch-air-distillations`
   (`fixtures/cmr-images/pitch-air-distillations.expected.json`), whatever image was sent. Ignored in live and replay mode.
3. Printable pitch CMR (`pitch/cmr-air-distillations.png` and `.pdf`) rendered from `fixtures/templates/cmr-iru2007.html`
   by `scripts/make-fixture-cmrs.ts --only pitch-air-distillations` (does not rewrite the other fixtures).
4. `CAPTURE_RATE_LIMIT_PER_MIN` (default 30) for the capture endpoint; `scripts/load-test-capture.ts` fires N concurrent uploads.
5. Docs: CLAUDE.md principle 7 exception, SPEC, DEMO.md (pitch day section), `.env.example`, `render.yaml`.

Out of scope: the hosted Render instance and its database (needs the user's go-ahead and workspace choice).
