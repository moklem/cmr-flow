---
quick_id: 261205-arc
slug: pitch-archive-records-search-demo
date: 2026-12-05
---

# Quick task 261205-arc: Pitch archive records (search and audit demo), route column removed from the records list

User request 2026-12-05 (pitch 2026-12-09): some CMRs are already in the database so search can be shown while the
records are audited; the route column goes, it is unnecessary information. The photos need not match the data, only
the data must differ per record.

## Tasks

1. `prisma/seed-data/archive-records.ts`: 16 invented deliveries (orders DSV-RD-2026-100201..100216, "Test" names,
   12 countries) with deviations and the office outcome (auto, clerk approve, edit then approve, reject, open).
2. `lib/demo/seed-archive.ts`: builds them through createCmr, the extraction pipeline (mock client with the prepared
   wire), the decision step and the office functions; seed-only clock (`withSeedClock` in `lib/cmr/ids.ts`) dates the
   history over the last four weeks; generic fixture photos labelled "Sample image, not this consignment".
3. Switch `DEMO_ARCHIVE_RECORDS` (demo reset) and `pnpm pitch:archive` (local, idempotent); createCmr option
   `enqueue: false` so no worker reads the record a second time.
4. Records list: route column and `RouteChip` removed; the search also matches the delivery city.
5. Tests (unit + integration), SPEC 24.17, DEMO.md, `.env.example`, `render.yaml`, PROGRESS.md.
