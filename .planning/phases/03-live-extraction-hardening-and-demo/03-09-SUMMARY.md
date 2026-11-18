---
phase: 03-live-extraction-hardening-and-demo
plan: 09
subsystem: testing
tags: [eval, openrouter, ledger, safety-gate, latency, recordings, nfr-01]

requires:
  - phase: 03-live-extraction-hardening-and-demo
    provides: "03-05 ExtractionTransportError kinds and check:model --ping; 03-07 writeRecording, recordingDirName and replay mode; 03-02 phone-photo expected files with safetyGate marker"
provides:
  - lib/eval/report.ts (scoreFixture, safetyGate, loadGateConfig, summarize, renderEvalMarkdown, renderEvalDocument)
  - lib/eval/ledger.ts (per-UTC-day call counter, canStartRun, pingAllowed)
  - lib/eval/percentile.ts (nearest-rank percentile, median, latencyStats, nfr01Verdict)
  - fixtures/eval-gate.json (the five typed fixtures whose printed order reference is hard-gated)
  - scripts/eval-extraction.ts (resumable, capped, recorded eval CLI with per-model reports)
  - scripts/report-latency.ts (median and p95 from extracted audit events)
  - docs/EVAL.md (generated comparison document, empty state until plan 03-11)
affects: [03-11 live eval, 03-12 real-device checks, 03-13 demo]

tech-stack:
  added: []
  patterns:
    - "Gate lists are data (fixtures/eval-gate.json), never derived from file names"
    - "Every paid attempt is counted in a local ledger before it is sent"
    - "Report written after every image so a cap or timeout never loses progress"

key-files:
  created:
    - lib/eval/report.ts
    - lib/eval/ledger.ts
    - lib/eval/percentile.ts
    - fixtures/eval-gate.json
    - fixtures/eval-reports/mock.json
    - scripts/report-latency.ts
    - docs/EVAL.md
    - tests/unit/eval/report.test.ts
    - tests/unit/eval/ledger.test.ts
    - tests/unit/eval/percentile.test.ts
    - tests/unit/eval/args.test.ts
  modified:
    - scripts/eval-extraction.ts
    - scripts/check-model.ts
    - lib/extraction/bootcheck.ts
    - package.json
    - .gitignore

key-decisions:
  - "Gate part two (printed order reference) covers only the five typed fixtures in fixtures/eval-gate.json; the screen phone photo, pod-blurred-100002 and the noref fixtures are reported only"
  - "A sample whose expected file says safetyGate false is never a negative, so it cannot fail the false-signature gate; it is still read, scored and reported"
  - "Rows without a usable answer count as misses in overall, typed and handwritten accuracy; a rate-limited image is not recorded as a row so --resume retries it"
  - "Replay reports are saved as replay-<set>.json so they can never overwrite a live model report of the same name"

patterns-established:
  - "Eval CLI sets EXTRACTION_MODEL, EXTRACTION_TOOL_CHOICE and EXTRACTION_REASONING in process.env before the lazy env proxy is first read, and forces EXTRACTION_FALLBACK=none so a live eval never silently replays"

requirements-completed: [NFR-01, NFR-08]

duration: ~50min
completed: 2026-11-18
---

# Phase 3 Plan 09: Eval tooling Summary

**Capped, resumable, recorded eval of free vision models with a data-driven two-part safety gate, a per-UTC-day call ledger that also counts pings, and a median/p95 latency report.**

## Accomplishments

- Pure library in `lib/eval/`: scoring moved out of the script unchanged in meaning (eleven key fields, absent boolean equals false), `safetyGate` with part (a) zero false signatures on every negative and part (b) printed order reference correct on the `refGated` stems only, `summarize`, and a Markdown renderer that ignores mock and replay reports (`There is no live run recorded yet` when nothing live exists).
- `fixtures/eval-gate.json` lists pod-clean-100002, pod-legacy-100003, pod-reservations-100008, pod-unsigned-100004, pickup-loading-res-100005; a data-file test checks each has a non-null expected order reference and that no `__` name and no pod-blurred-100002 is listed.
- Ledger `.eval-ledger.json` (gitignored): `recordCall` before every live request, `canStartRun(planned)` with margin 2 under 50 (false at count 34 for 15 images), `pingAllowed` (refused at count 49, allowed at 47, `--force` overrides), corrupt file treated as empty with a warning, new UTC day starts at 0.
- `scripts/eval-extraction.ts` rewritten: `--model`, `--tool-choice`, `--reasoning`, `--only`, `--resume`, `--record`, `--gate`, `--markdown`, `--force`, `--retry-parse` (off by default). Scans only `fixtures/cmr-images` and `fixtures/phone-photos`. 3.5 s spacing, rate limit stops cleanly with "cap reached, rerun with --resume after 00:00 UTC" (exit code 2), other transport kinds become failed rows. One report per model in `fixtures/eval-reports/<dir>.json`, raw bodies through `writeRecording` with `--record`. Refuses a run that would pass the ledger margin.
- `scripts/check-model.ts --ping` now calls `recordCall` right before its one request, prints `ledger today: n of 50`, and refuses (exit 1, no call) via `pingAllowed` unless `--force` (the argv parser in `lib/extraction/bootcheck.ts` accepts `--force`).
- `scripts/report-latency.ts` (`pnpm report:latency [--since ISO] [--model slug] [--include-replay]`): read-only SQL over `extracted` events joined to `CmrRecord.capturedAt`, prints count, median and p95 of capture-to-extracted and of the model call plus the NFR-01 verdicts; never prints record content; replay events excluded by default.
- New scripts: `eval:gate`, `record:extraction`, `report:latency`. `docs/EVAL.md` is generated (`pnpm eval:extract --markdown`, also after every run).
- No live OpenRouter call was made. Verified in mock mode: `pnpm eval:extract --only pod-clean-100002,not-a-cmr --gate` exits 0, full mock run passes the gate (0 of 3 false signatures, gated refs 5 of 5), `--markdown` works.

## Task Commits

1. Task 1, pure eval library, gate data file and tests: 3d1cffa
2. Task 2, eval CLI, latency report, check-model ledger, scripts, docs/EVAL.md: 27f193a

## Verification

`pnpm vitest run --project unit tests/unit/eval tests/unit/extraction/bootcheck.test.ts` (53 tests), `pnpm lint`, `pnpm typecheck` pass. Acceptance greps: `refGated` appears 14 times in non-comment lines of `lib/eval/report.ts`; no `startsWith`, `includes('__')`, `noref` or `blur` in it; no print of `OPENROUTER_API_KEY` in the three scripts (only a "not set" message and a set/NOT set status in check-model, as before).

## Deviations from Plan

### User-decided scope (waived phone-photo target)

**1. [User decision 2026-11-18, phone photos waived] Phone-photo assumptions adjusted**
- The plan assumed six or more phone photos with blur, shadow, tilt and unsigned variants. There is exactly one, `pod-legacy-100003__android-screen.jpg` (`safetyGate: false`, `captureMedium: "screen"`, signed box 24), per plan 03-02's summary.
- The gate logic holds with zero or one phone file: it is not in `refGated`, it is not a negative (the `safetyGate: false` marker is honoured in `scoreFixture`, also for a hypothetical unsigned screen photo), and it is read and reported in the table and in the reported-only order-reference column. Unit tests use hand-built rows for the blur, shadow and tilt cases the plan listed, and one test reads the real expected file of the screen photo. The eval budget is 10 images per model (9 generated plus 1 phone photo), not 15.

### Auto-fixed Issues

**2. [Rule 1 - Bug] NFR-01 verdict compared milliseconds with second limits**
- **Found during:** Task 1 (the unit test failed before the commit)
- **Fix:** `nfr01Verdict` limits are 30_000 and 60_000 ms; tests cover both sides.
- **Files modified:** `lib/eval/percentile.ts`

### Judgement calls

**3. `check:model --ping` is counted in every mode.** The plan says no ledger entry in mock or replay mode. The ping builds an `OpenRouterClient` directly and sends a real request whatever `EXTRACTION_MODE` is, so skipping the count there would leave real requests out of the daily total (T-03-36). It is always counted. The eval script itself makes no ledger entry in mock or replay mode, as specified.

**4. Replay report file name.** A replay run writes `fixtures/eval-reports/replay-<set>.json` (model field is the set name) instead of `<set>.json`, so it can never overwrite a live report of the same model directory.

**5. Extra test file** `tests/unit/eval/args.test.ts` (argv parsing of the eval and latency scripts, no directory argument exists). Not in the plan's file list.

## Known Stubs

None. `docs/EVAL.md` shows the empty state by design until plan 03-11 records live runs.

## Notes for the user

- In mock mode the phone-photo stem has no mock scenario (the mock client reads only `fixtures/cmr-images`), so its mock row scores 5/11 and its order reference shows wrong. This is a mock limitation and, by design, does not affect the gate; the live and replay runs score it from the real model answer.
- `fixtures/eval-reports/mock.json` is committed once as the plan's acceptance describes; any later mock run changes its timestamp and latencies.
- The old gitignored `fixtures/eval-report.json` is no longer written.

## Self-Check: PASSED

Files verified present: lib/eval/report.ts, lib/eval/ledger.ts, lib/eval/percentile.ts, fixtures/eval-gate.json, fixtures/eval-reports/mock.json, scripts/report-latency.ts, docs/EVAL.md, tests/unit/eval/*.test.ts. Commits 3d1cffa and 27f193a exist.
