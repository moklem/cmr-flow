---
quick_id: 261118-nxt
slug: upgrade-next-16-4-6
date: 2026-11-18
status: complete
---

# Quick task 261118-nxt: Upgrade Next.js 16.4.4 to 16.4.6 (security advisories)

## What changed

`pnpm audit --prod` reported two moderate Next advisories (GHSA-mfr8-8qww-v76h and a second `'use cache'`
cache-leak advisory; vulnerable >=16.2.0/16.3.0 <=16.4.4, patched >=16.4.5), and Next's build gate exited 1
on the first build after each source change. Both are gone with 16.4.6.

- `next` 16.4.4 to **16.4.6** and `eslint-config-next` 16.4.4 to **16.4.6**, exact pins, via
  `pnpm add next@16.4.6 eslint-config-next@16.4.6 --save-exact` (not `next upgrade`).
- pnpm 12's release-age gate did not block 16.4.6; `pnpm-workspace.yaml` was not touched (its stale
  `16.4.4` entries in `minimumReleaseAgeExclude` are harmless and left as is).
- `next-intl` 4.14.9 peer range (`next ^16.0.0`) and `@serwist/turbopack` 9.5.13 (`next >=14`) accept
  16.4.6. Serwist stays pinned at 9.5.13 and builds fine.
- `CLAUDE.md` stack table and version-compatibility table updated from 16.4.4 to 16.4.6 (three mentions).
  No other docs or `.planning/PROJECT.md` mention the pin.

## Verification

| Check | Result |
|---|---|
| `pnpm build` (first attempt) | exit 0, no security recommendation printed (only the existing Turbopack "dynamic filesystem access" tracing warnings) |
| `pnpm lint` | clean |
| `pnpm typecheck` | clean |
| `pnpm vitest run --project unit` | 76 files, 937 tests passed |
| Playwright Pixel 7: offline-shell, security-headers (2), scan-pod-clean | 4 passed |
| `pnpm audit --prod` | 1 high left (see below) |

## Remaining audit finding

- high: `picomatch` ReDoS (GHSA-fc5q-39xc-vjpf), vulnerable `<=4.0.7`, **no patched version**, 29 paths, reached through
  `@scalar/api-reference-react` (unhead, unplugin, vite, tinyglobby). Recorded only, not acted on. It is a
  build-time glob library inside the API docs UI dependency tree, not reachable by user input at runtime.

`pnpm peers check` still lists the existing unmet `eslint` ^9 peers of `eslint-config-next`'s plugins
(ESLint 10.14.0 is installed); unchanged by this upgrade.
