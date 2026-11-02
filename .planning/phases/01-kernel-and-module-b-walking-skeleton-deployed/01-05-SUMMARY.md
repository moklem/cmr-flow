---
phase: 01-kernel-and-module-b-walking-skeleton-deployed
plan: 05
subsystem: domain-model
tags: [zod, field-registry, wire-schema, validation, rules-as-data, natural-earth, scrypt, seed]

requires:
  - phase: 01-02
    provides: Prisma models Order, ApiKey, OfficeUser, CaptureLink; JsonValue
  - phase: 01-03
    provides: newToken()
  - phase: 01-04
    provides: kernel-guard test (seed.ts is allow-listed; it writes no history table)
provides:
  - cmrFieldsSchema / emptyCmrFields (SPEC §8) with hashed phone assertions
  - FIELD_REGISTRY, KEY_FIELD_PATHS, keyValues, getField, listLeaves, path helpers
  - flat wire schema (documentType), toCmrFields / toWire, wireJsonSchema, wireShape
  - applyEdits (goods-totals override rule) and confidenceTone
  - validateFields (FR-B-13) with injected now / captureDate / isoCountries, parseEuropeanNumber
  - Flag types and FLAG_SEVERITY
  - data/eu-members.json, data/route-rules-meta.json, Natural Earth 50m borders, zod loaders
  - scrypt hashPassword / verifyPassword
  - idempotent seed (10 orders, demo API key, office users, Demo dock link)
affects: [01-06, 01-07, 01-08, 01-09, 01-10, 01-11, 01-12]

tech-stack:
  added: []
  patterns:
    - "One FLAT table drives wire zod schema, toCmrFields and toWire (round trip cannot drift)"
    - "Pure validators take injected time and an injected ISO country set"
    - "Rules as data: loaders validate data/*.json with zod; no country list in logic"

key-files:
  created:
    - lib/cmr/schema.ts
    - lib/cmr/fields.ts
    - lib/cmr/wire.ts
    - lib/cmr/edits.ts
    - lib/cmr/tone.ts
    - lib/validation/types.ts
    - lib/validation/numbers.ts
    - lib/validation/rules.ts
    - lib/data/loaders.ts
    - lib/auth/scrypt.ts
    - data/eu-members.json
    - data/route-rules-meta.json
    - data/borders/ne_50m_admin_0_countries.geojson
    - scripts/fetch-borders.ts
    - prisma/seed.ts
    - prisma/seed-data/orders.ts
    - tests/unit/cmr/sample.ts
    - tests/unit/cmr/schema-wire.test.ts
    - tests/unit/cmr/fields.test.ts
    - tests/unit/validation/numbers.test.ts
    - tests/unit/validation/rules.test.ts
    - tests/unit/data/loaders.test.ts
    - tests/unit/scrypt.test.ts
    - tests/integration/seed.test.ts
  modified:
    - docs/PROGRESS.md

key-decisions:
  - "Key wire fields carry {v,c}; plain wire values get confidence 0.8 and source 'typed'; a signature or stamp that is true gets source handwritten or stamp; a confident 'false' keeps its confidence with source 'absent'"
  - "goodsConfidence is one plain number applied to all goods leaves (the plan listed it among the {v,c} objects, but a single confidence for the whole goods block is what the model can report)"
  - "Weight bound follows SPEC literally: invalid when <= 0 or >= 44000 kg"
  - "Plate check is case-tolerant (value uppercased for the test only, value unchanged)"
  - "isoCountries is an optional option of validateFields; without it only the shape /^[A-Z]{2}$/ is checked, so rules.ts reads no file"
  - "Human-typed leaves (source user/office) keep their confidence when a rule fires; the issue is still reported"
  - "Seed API key: sha256 hex of the full key stored in ApiKey.hash; SEED_API_KEY pins it, otherwise a generated key is printed once"

patterns-established:
  - "Seed exports runSeed(db, env, { now }) and only runs main() when executed as a script, so tests import it"
  - "labelKey = fields.<path without []>; the fields message namespace is created by the first UI plan"

requirements-completed: [FND-05, FND-06, FR-B-13, FR-X-03]

duration: 60min
completed: 2026-11-02
---

# Phase 1 Plan 05: Field model, wire schema, validation rules, rules-as-data and seed Summary

**One SPEC §8 field model with a registry that drives every UI, a flat wire schema that round-trips to it, deterministic FR-B-13 validators with injected time, validated rules-as-data files with the Natural Earth borders, and an idempotent seed of 10 invented orders, a hashed API key, scrypt office users and a demo capture link.**

## Accomplishments

- `cmrFieldsSchema` covers every SPEC §8 key, plus plain `assertions { podAssertion, box24Acknowledged }` that live inside version data. `emptyCmrFields()` is all `{null, 0, 'absent'}`.
- `FIELD_REGISTRY` maps each leaf to IRU box, legacy box, Convention article, group, key flag and editability (reservations: box 8 vs 18). Exactly the 11 SPEC key paths are `isKey`; `goods.packagesTotal` and `goods.weightTotalKg` are virtual entries. `keyValues` sums goods with the minimum confidence of the summed leaves; a first-line override (several lines) wins over the sum.
- Wire schema: `documentType` (cmr | other | unknown), `{v,c}` key fields, `pageNotes`, verbatim weight text. `toWire(toCmrFields(sample))` deep-equals the sample; `wireJsonSchema()` is `z.toJSONSchema(wireSchema)`; `wireShape` is exported for per-key salvage in 01-07.
- `applyEdits` validates paths and value formats; goods totals: one line set directly, none creates a line, several store an override on the first line (tested, documented in code). `confidenceTone` shared by confirm and office surfaces.
- `validateFields`: date window (-120..+7 days of capture), receipt before pickup, weight, packages, ISO country, plate; confidence capped at 0.3; weight re-parsed from the verbatim text (`WEIGHT_REPARSED`); never sets a null; `new Date()` count in rules.ts is 0.
- `parseEuropeanNumber`: "1.250,5" 1250.5, "1 250" 1250, "12,500 kg" 12500, "1,250" 1250, "12.5" 12.5, "0,85" 0.85, junk null.
- Data: `eu-members.json` (27 members), `route-rules-meta.json` (version 2026-11-02.1, checkedOn, staleAfterDays 90, sources incl. Natural Earth), borders file, zod loaders and `loadIsoCountries()` from `ISO_A2_EH` (excluding "-99"). Tests confirm BE is signed-not-ratified, EU non-parties are BE, HR, CY, IE, MT, and FR/NO/XK are present.
- Seed: 10 orders `DSV-RD-2026-100001..100010` (100006 fixed 2026-10-30, 100007 fixed 2026-11-16, same Budapest to Belgrade lane; 100002 Hamburg 20457 to Poznań 61-001, 24 pallets 12500 kg; 100005 not accepting digital; 100009 UN 1993 class 3; 100010 domestic DE), API key "demo", office users from `BACKOFFICE_USERS`, "Demo dock" link URL printed. Verified by running `pnpm db:seed` twice against the dev DB (10 orders, 2 users, 1 key, 1 link).

## Task Commits

1. Task 1 (field schema, registry, wire, edits, tone): `397055c`
2. Task 2 (validation rules, numbers, flag types): `ce5a138`
3. Task 3 (data files, loaders, scrypt, seed): `fc5491c`
4. Progress note: `80480b5`

## Borders file provenance

`data/borders/ne_50m_admin_0_countries.geojson` was downloaded by `scripts/fetch-borders.ts` from the plan's named source, `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson` (Natural Earth, public domain) on 2026-11-02. Size 3,083,490 bytes (3.05 MB), 242 features, sha256 `3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb`. Only 3 features have `ISO_A2_EH` = "-99" (Somaliland, Northern Cyprus, Siachen). The URL, license and date are recorded in `data/route-rules-meta.json`.

## Verification

- `pnpm vitest run` (unit + integration): 22 files, 196 tests pass (includes the kernel guard and the seed integration test).
- `pnpm lint` and `pnpm typecheck` pass.
- `pnpm db:seed` run twice: second run leaves 10 orders; no `deleteMany`/`TRUNCATE` in `prisma/seed.ts`.
- Not run: Playwright e2e (this plan touches no UI or route; the three existing e2e specs were not re-run).

## Deviations from Plan

None that change behaviour. Choices within the plan's freedom are listed under key-decisions (notably `goodsConfidence` as a plain number, case-tolerant plate check, optional `isoCountries`). Two small additions: `tests/unit/cmr/sample.ts` (shared fully specified wire sample) and `tests/unit/scrypt.test.ts` (the plan listed no scrypt test).

## Threat model

T-01-23 scrypt N=16384 with 16-byte salt and `timingSafeEqual`, plaintext only in env; T-01-24 only the sha256 of the API key is stored, a generated key is printed once; T-01-25 fixed raw.githubusercontent URL, loader validates structure; T-01-26 invented companies, streets and plates, test checks "Test" in company names and the plate pattern; T-01-27 validators lower confidence and re-parse weights from the verbatim text, never invent values.

## Known Stubs

None. The `fields.*` message namespace for `labelKey` is intentionally not created here; the first plan that renders field labels (01-10 or 01-11) adds it.

## Issues Encountered

A multi-line bash heredoc with a trailing `export PATH=...` line failed to parse; the test files were written with the Write tool instead. No effect on the result.

## Self-Check: PASSED

All listed files exist and commits `397055c`, `ce5a138`, `fc5491c`, `80480b5` are in `git log`.
