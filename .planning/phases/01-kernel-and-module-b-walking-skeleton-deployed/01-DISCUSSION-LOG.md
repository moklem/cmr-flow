# Phase 1: Kernel and Module B walking skeleton (deployed) - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-11-02
**Phase:** 1-Kernel and Module B walking skeleton (deployed)
**Areas discussed:** Extraction model + tool choice; Hosting, cost and dev setup; Integrity (originals, audit, PII); Auto-approval + confirm UX

---

## Extraction model + tool choice

| Question | Options | Selected |
|---|---|---|
| Default model / tool mode | claude-sonnet-5 + forced; claude-sonnet-5.5 + auto; Leave to Phase 4 | Other: free OpenRouter model (prototype) |
| Invalid tool output | One retry then EXTRACTION_FAILED; Salvage valid fields | Salvage valid fields |
| Mock fixture selection | By image sha256; Filename / scenario header; You decide | Filename / scenario header |
| Free model slug | Pick at Phase 4 via boot check; Pick one now; Free default + paid fallback | Pick at Phase 4 via boot check |
| Salvaged records downstream | Always needs review; Normal rules | Always needs review, never auto-approve |
| Scenario header guard | Only in mock mode; Also on deployed demo | Only when EXTRACTION_MODE=mock |

**Notes:** Free models may lack vision or forced tool choice and may log prompts; default tool choice set to `auto` by Claude.

---

## Hosting, cost and dev setup

| Question | Options | Selected |
|---|---|---|
| Render plan | Paid always-on; Free + keep-alive; Paid only for demo week | Free tier + keep-alive ping |
| Email | Resend + console fallback; Console only | Resend over HTTPS, console fallback |
| Repo path | Move to C:\dev\cmr-flow; Enable long paths; Try here first | Enable Windows long paths, stay here |
| Deploy scope | Deploy when path works; Deploy early | Deploy once capture-to-review works |

---

## Integrity: originals, audit, PII

| Question | Options | Selected |
|---|---|---|
| Originals | Exact bytes; Re-encode | Exact bytes, sha256 on receipt |
| PII in chain | Pseudonymous actorRef; Names in chain | Pseudonymous actorRef + ActorProfile |
| Claim level | Tamper-evident + head hash; + external anchoring | Tamper-evident + head hash |
| Locking | FOR UPDATE on CmrRecord; Optimistic retry | FOR UPDATE on CmrRecord |

---

## Auto-approval + confirm UX

| Question | Options | Selected |
|---|---|---|
| Scored MATCHED auto-approve? | Exact ref only; Scored can approve | Exact ref only |
| Box 24 crop | Model bbox; Fixed region; Full page only | Full page only in Phase 1 |
| Sampling | Deterministic; Random; None in Phase 1 | No sampling in Phase 1 |
| Fixture scenarios | clean POD; reservations/mismatch; unsigned + not-a-CMR; duplicate + unmatched | All four |

---

## Claude's Discretion

- Module/file layout, scenario header format, back-office layout, seed users, i18n scope.
- D6, D8, D9, D11, D12 followed research defaults without discussion.

## Deferred Ideas

- Box-24 crop via bbox, auto-approval sampling, external hash anchoring, demo scenario picker UI.
