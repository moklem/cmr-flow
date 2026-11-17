---
phase: 03-live-extraction-hardening-and-demo
plan: 07
subsystem: extraction
tags: [replay, recordings, dhash, fallback, openrouter, vitest]

requires:
  - phase: 03-live-extraction-hardening-and-demo
    provides: ExtractionTransportError with kind, bounded live client, extract handler (plan 03-05)
provides:
  - lib/extraction/recordings.ts (recordingDirName, resolveRecording, dhashOfBytes, hamming64, readIndex, writeRecording, loadRecordingRaw, zod index schema)
  - ReplayExtractionClient (EXTRACTION_MODE=replay, no API key) and FallbackExtractionClient (EXTRACTION_FALLBACK=replay)
  - replay marker (provider replay:<recorded>, replay true in the extracted event and the extraction projection)
  - env keys EXTRACTION_REPLAY_SET, REPLAY_LATENCY_MS, EXTRACTION_FALLBACK
  - committed unit-test recording set tests/fixtures/recordings/test-set
affects: [03-09 eval script writes recordings with writeRecording, 03-10 pre-processed inbox records, 03-11 live eval recordings, 03-12 deploy env]

tech-stack:
  added: []
  patterns:
    - "Recording sets are directories keyed by a sanitised slug; stems only match index keys; no path is built from request input"
    - "A replay miss is a non-retryable transport error (kind bad_request), so the handler fails the record once and visibly"

key-files:
  created:
    - lib/extraction/recordings.ts
    - lib/extraction/replay.ts
    - tests/unit/extraction/recordings.test.ts
    - tests/unit/extraction/replay.test.ts
    - tests/unit/extraction/fallback.test.ts
    - tests/integration/extract-replay.test.ts
    - tests/fixtures/recordings/test-set/index.json
    - tests/fixtures/recordings/test-set/pod-clean-100002.json
  modified:
    - lib/extraction/client.ts
    - lib/extraction/index.ts
    - lib/extraction/pipeline.ts
    - lib/env.ts
    - .env.example
    - tests/unit/env.test.ts
    - tests/unit/extraction/mock.test.ts

key-decisions:
  - "Replay misses use kind bad_request so extractHandler fails the record at once instead of retrying an image that cannot match"
  - "The runtime fallback is a decorator class in replay.ts (mode stays live), which keeps openrouter.ts unchanged; it rethrows the ORIGINAL live error on any replay failure"
  - "dHash applies EXIF rotation and flattens alpha before the 9x8 greyscale resize; undecodable bytes give a null hash (a miss), never an exception"
  - "writeRecording takes the response text and writes it byte for byte; an object is serialised with two-space indent; the stem 'index' is reserved"

patterns-established:
  - "Test set recordings are labelled with a note field in index.json when they are not real model output"

requirements-completed: [NFR-01]

duration: ~35min
completed: 2026-11-18
---

# Phase 3 Plan 07: Replay extraction client Summary

**A third ExtractionClient replays the model's recorded raw chat-completion bodies through the normal parser and pipeline (resolution: scenario, file-name stem, exact sha256, 64-bit dHash within Hamming 10), marks every answer as replay, fails visibly on a miss, and can serve as a runtime fallback after a live transport error.**

## Accomplishments

- `lib/extraction/recordings.ts`: `recordingDirName` turns `google/gemma-4-31b-it:free` into `google__gemma-4-31b-it__free` and throws on anything outside letters, digits, dot, underscore, hyphen (traversal, leading dot, `..`). `resolveRecording` is pure and uses `Object.hasOwn` so `__proto__` or path-like scenarios never hit. `dhashOfBytes` is a sharp 9x8 difference hash; the unit tests assert distance at most 10 for a quality-85, 70 percent re-encode and more than 10 between `pod-clean-100002` and `not-a-cmr`. `readIndex` validates with zod and returns null for a missing set; `loadRecordingRaw` rechecks the entry file name; `writeRecording` writes the body byte for byte and merges a sorted LF index entry (sha256 and dHash of page 1, latency, provider, usage).
- `ReplayExtractionClient` (`mode = 'replay'`): returns the recorded body unchanged, `model` from the recording, `provider` `replay:<recorded provider>`, `replay: true`, and `latencyMs` equal to min(recorded, `REPLAY_LATENCY_MS`) with an abortable sleep. Missing set, unreadable index, no page, undecodable image and no match all throw `ExtractionTransportError` (kind `bad_request`, message names the reason).
- `getExtractionClient` maps `EXTRACTION_MODE=replay`; `acceptMockScenario` and `scenarioFor` still return undefined outside mock mode (tested for replay). `ExtractionClient.mode` and the scenario helpers now use the shared `ExtractionMode` type.
- Pipeline stores `replay: true` in the `extracted` event payload and the `extraction` projection only when the response is a replay, so existing records and snapshots are unchanged.
- Env: `EXTRACTION_MODE` accepts `replay` (needs neither key nor model; live still needs a model), `EXTRACTION_REPLAY_SET` (regex plus no leading dot), `REPLAY_LATENCY_MS` (0 to 30000, default 1500), `EXTRACTION_FALLBACK` (`none|replay`, default none). All documented in `.env.example`.
- `FallbackExtractionClient(live, replay)`: after any `ExtractionTransportError` it tries the replay for the same request, logs `extraction.fallback` with the original error kind and status, and returns the replay answer; on a miss (or any replay error) it rethrows the original live error. A successful HTTP answer with unusable content never triggers it. `getExtractionClient` wraps the live client when `EXTRACTION_FALLBACK=replay`. A code comment records the honest limit: only uploaded files and seeded records can match, a camera photo of a printed page cannot, so the real in-pitch fallback is plan 03-10's pre-processed records.
- Test set `tests/fixtures/recordings/test-set/` holds one entry for `pod-clean-100002`, built from the existing expected wire with provider `test-provider`; its `index.json` `note` says it is a unit-test fixture, not a model recording.

## Task Commits

1. **Task 1: Recordings library** - `e7a4ff4` (feat)
2. **Task 2: Replay client, env switch, honest markers** - `7bdbfd8` (feat)
3. **Task 3: Runtime fallback tests** - `5f77711` (test)

The `FallbackExtractionClient` class itself was written together with the replay client and is part of commit `7bdbfd8` (it is wired in `index.ts` in that commit); commit `5f77711` adds its tests.

## Verification

- `pnpm vitest run --project unit`: 74 files, 926 tests pass (new: 26 recordings, 8 replay, 8 fallback, 5 env replay tests, 1 scenario test).
- `pnpm vitest run --project integration tests/integration/extract-replay.test.ts tests/integration/extract-pipeline.test.ts tests/integration/captures-mock-live.test.ts`: 25 tests pass. The replay integration test asserts `replay: true`, provider starting with `replay:` and the recorded model in the event payload and the projection, the same parse status as the recorded body, and, through the real `extractHandler` with a set that has no recordings, EXTRACTION_FAILED with no version 1 and no extraction projection.
- `pnpm lint` and `pnpm typecheck` clean on the changed files (full `pnpm lint` also ran green once after Task 1).
- No live OpenRouter call was made; the live client is only exercised with an injected `fetch`.

## Deviations from Plan

None - plan executed as written. Notes:

- The plan allowed the fallback in either `openrouter.ts` or a decorator; the decorator was chosen, so `openrouter.ts` is untouched.
- A miss uses `kind: 'bad_request'` (not stated in the plan) so the existing handler fails the record at once and no free-model call or retry delay is spent on an image that cannot match.
- The test set was generated with a throwaway script that was deleted afterwards; only the resulting two JSON files are committed.

## Issues Encountered

None. A first integration run failed only because the test helper passed bytes with a stale sha256; fixed in the test.

## Notes for later plans

- Plan 03-09 and 03-11 should call `writeRecording(recordingDirName(model), stem, rawResponseText, meta)` with the exact response text and the exact page-1 bytes sent; the replay resolver relies on the stored sha256 and dHash.
- `REPLAY_LATENCY_MS` defaults to 1500 ms; set it higher in a pitch rehearsal if a more realistic wait is wanted.
- Render env for plan 03-12: `EXTRACTION_MODE=live` with `EXTRACTION_FALLBACK=replay` and `EXTRACTION_REPLAY_SET=<model dir>` once recordings are committed under `fixtures/recordings/`.

## Known Stubs

None.

## Threat Flags

None. T-03-27 to T-03-30 are mitigated as planned: set names, stems and entry file names are validated and tested with traversal strings, replay output is marked in provider, event and projection, a client-supplied scenario is ignored outside mock mode, and the only committed recording set is built from invented fixtures.

## Self-Check: PASSED

- Commits e7a4ff4, 7bdbfd8, 5f77711 exist.
- Created files exist: lib/extraction/recordings.ts, lib/extraction/replay.ts, tests/unit/extraction/recordings.test.ts, tests/unit/extraction/replay.test.ts, tests/unit/extraction/fallback.test.ts, tests/integration/extract-replay.test.ts, tests/fixtures/recordings/test-set/index.json, tests/fixtures/recordings/test-set/pod-clean-100002.json.
