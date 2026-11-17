# Phase 3: Live extraction, hardening and demo (pitch scope, Module B) - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-11-17
**Phase:** 3-live-extraction-hardening-and-demo
**Areas discussed:** Live model and accuracy bar, NL/PL translations and accessibility, Pitch day demo setup
**Not selected:** Offline shell and real devices (roadmap defaults apply)

---

## Live model and accuracy bar

### Which model for the first live eval
| Option | Description | Selected |
|--------|-------------|----------|
| claude-sonnet-5, forced tool | Forced tool works everywhere, lowest latency | |
| claude-sonnet-5.5, auto tool | Newest, auto + retry, adaptive thinking latency | |
| Run both, pick by eval table | Small cost, shows comparison | |
| Other | User: no Claude/Anthropic models, wants a free model | ✓ |

**User's choice:** Free OpenRouter model, no Anthropic. Claude queried `/models` (11 free vision models; three strong candidates with tools and tool_choice).

### How to pick the free model
| Option | Description | Selected |
|--------|-------------|----------|
| Compare 3, pick by eval table | gemma-4-31b, nemotron-3.5-super-vl, particle-1 over two days | ✓ |
| Only gemma-4-31b-it:free | Single run | |
| You decide | Claude picks at plan time | |

### Daily cap (about 50 requests/day free)
| Option | Description | Selected |
|--------|-------------|----------|
| Stay at zero credit | Spread eval over days | ✓ |
| Add one-time $10 credit | Lifts limits to about 1000/day | |

### Test images
| Option | Description | Selected |
|--------|-------------|----------|
| Phone photos of printed invented CMRs | 6+ photos, also calibrates thresholds | ✓ |
| Generated fixtures only | Fast, optimistic numbers | |

### Accuracy bar
| Option | Description | Selected |
|--------|-------------|----------|
| Hard gate on safety fields only | Zero false signatures, order ref on typed; rest reported | ✓ |
| 90% on all key fields | Prompt tuning until met | |
| You decide | Set after first live run | |

### Data policy
| Option | Description | Selected |
|--------|-------------|----------|
| Paid slug, data_collection deny | Needs credit | |
| Free-tier slug allowed | May log prompts, only invented data sent | ✓ |
| Paid with EU-pinned ZDR | Strictest | |

### Demo fallback
| Option | Description | Selected |
|--------|-------------|----------|
| Pre-processed records plus env switch to mock | Uses what exists | |
| Recorded real-model replay mode | New small mode replaying saved real responses | ✓ |
| No fallback, live only | Simplest | |

---

## NL/PL translations and accessibility

| Question | Options | Selected |
|----------|---------|----------|
| NL/PL scope | Driver-facing only / Driver plus office | Driver-facing only |
| Translation process | Claude + teammate spot-check / Claude, no human check | Claude, no human check |
| Accessibility pass | axe in Playwright + size check / manual only | axe in Playwright + size check |
| Lighthouse 80 | Report it / Hard gate | Report it |

**Notes:** Dropping the human spot-check amends NFR-05 and ROADMAP criterion 3; reporting Lighthouse amends criterion 2.

---

## Pitch day demo setup

| Question | Options | Selected |
|----------|---------|----------|
| Pitch date | Within 2 weeks / Later than early December | Later than early December; user later gave first test run 2026-12-02 and final presentation 2026-12-09 |
| Demo opening | Arrival QR / Reusable capture link | Arrival QR |
| Hosting | Render Free + keep-alive / Paid Starter | Render Free + keep-alive |
| Demo reset | Script + admin button / Script only | Script + admin button |

**Notes:** Free Postgres expires 30 days after creation, so it must be recreated before a pitch after early December.

---

## Claude's Discretion

- Security and privacy defaults (NFR-06, NFR-07), offline shell scope, real-device matrix, tool-choice mode per model, prompt wording, replay file format, axe rule set, CI wiring.

## Deferred Ideas

- Paid credit or paid model, paid Render tier, human NL/PL review, NL/PL office screens, `/a/<token>` offline shell, Module A items (Phase 4).
