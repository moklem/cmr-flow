# Phase 2: Office completeness, route checker and external API - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-11-10
**Phase:** 2-Office completeness, route checker and external API
**Areas discussed:** Route data source, Route check in office, API keys and webhooks, QR sheet and KPIs

---

## Route data source

| Question | Options | Selected |
|----------|---------|----------|
| ORS key before the demo? | Yes, free key / Not sure yet / No, fixtures only | Yes, free key |
| Recorded route fixtures | Record script, committed / Hand-built straight lines / Cache only | Record script, committed |
| How to determine countries crossed | Keep Natural Earth polygons / ORS countryinfo + polygons as check / ORS countryinfo only | Keep Natural Earth polygons |
| Default provider on hosted demo | Fixture first, live for rest / Live ORS first, fixture fallback / ROUTE_MODE env switch | Live ORS first, fixture fallback |

**Notes:** On the fixtures question the user first asked whether another API could provide border crossings and noted no LLM should be needed. Clarified that no LLM is involved, presented ORS `countryinfo` and HERE `spans=countryCode` as alternatives, and the user kept the Natural Earth approach.

---

## Route check in office

| Question | Options | Selected |
|----------|---------|----------|
| When the check runs | On order link + on demand / Only on demand / Every capture via queue job | On order link + on demand |
| Surfaces (multi-select) | Record Route check tab / Inbox chip / Orders page / Standalone page | Route check tab, Inbox chip |
| Transit override UX | Chips + reason / Chips, no reason / Free-text list | Chips with add/remove + reason |
| Inputs | Order data with CMR fallback / Order only / CMR fields only | Order data, CMR fields as fallback |

---

## API keys and webhooks

| Question | Options | Selected |
|----------|---------|----------|
| Creating keys and webhooks | Admin page + seed key / API only + seed key / Admin page, no seed key | Admin page + seed key |
| Events that fire in Phase 2 | Phase 1 events only / Only approved, rejected, needs_review / All eight | Phase 1 events only |
| SSRF guard on localhost | Block private, allow localhost in dev / Block all / Env allowlist | Block private, allow localhost in dev |
| API approve/reject behaviour | Same rules, actor = key / Scoped keys / Override flags | Same rules, actor = the API key |
| podStatus and payload | Order-level in kernel / Computed at send time | Order-level, updated in the kernel |

**Notes:** The user twice asked for a real explanation of what API keys and webhooks are for. A concrete walk-through (DSV IT polling with a key; webhook push on approval, signing, retries, delivery log) was given, then the user said "I choose what you recommend."

---

## QR sheet and KPIs

| Question | Options | Selected |
|----------|---------|----------|
| What a capture QR does | One reusable link per location / Single-use / Reusable with expiry | One link per location, reusable |
| A4 sheet languages | One page, big QR + 4 blocks / One page per language / Generated PDF | One page: big QR + 4 short blocks |
| KPI "today" and median | Approved today, Berlin day / Rolling 24 h / Selectable range | Approved today, Europe/Berlin day |
| KPI placement and refresh | Inbox top, refresh on load / Inbox, 30 s auto-refresh / Separate page | Inbox, auto-refresh every 30 s |

---

## Claude's Discretion

- File layout, queue job names, cache table shape, pagination and cursor format, API rate limits, `/api-docs` access, stale-rules banner wording, OpenAPI library choice.

## Deferred Ideas

- Leaflet route map (FR-R-05), orders page verdicts and create-CMR (Phase 3), standalone route-check page, API key scopes, CSV export (FR-O-07), IML/OLF mapping table (FR-API-05), per-language or PDF QR sheets.
