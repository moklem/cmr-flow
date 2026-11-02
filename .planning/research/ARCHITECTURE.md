# Architecture Research

**Domain:** Document-digitization / eCMR-ready web app (Next.js monolith, Postgres-only infrastructure, vision-AI extraction, hash-chained audit)
**Researched:** 2026-11-02
**Confidence:** MEDIUM-HIGH (library behaviour verified against pg-boss / Next.js / Prisma docs; Postgres concurrency reasoning is first-principles; Render specifics and OpenRouter specifics are MEDIUM/LOW and flagged inline)

---

## 0. Verdict on the SPEC architecture (§5-§7, §14, §22)

The SPEC's shape is right and should be kept: **one Next.js app, Postgres as the only stateful dependency (data + blobs + queue), thin HTTP layer over pure domain functions.** For a 2-week prototype, anything more distributed (separate worker service, S3, Redis, event bus) is rework risk with no demo value.

It needs **sharpening in 15 places**. The ones that would cause rework or demo-day failure if left as written are marked **(!)**.

| # | SPEC says | Change | Why |
|---|-----------|--------|-----|
| 1 (!) | `appendEvent`: lock the last event `SELECT ... FOR UPDATE` | **Lock the parent `CmrRecord` row** (or `pg_advisory_xact_lock`) and keep `@@unique([cmrId, seq])` as backstop | Locking the last audit row does not protect the first insert (no row to lock) and, under READ COMMITTED, a waiter re-reads an unchanged row and computes the same `seq` -> unique violation instead of serialization. Locking the parent also serializes `currentVersion++`. |
| 2 (!) | Many call sites write versions/events/flags | **One write path ("mutation kernel")** `cmrService.mutate()`: lock -> version -> audit event -> projection update -> webhook outbox -> enqueue next job, all in one tx | Hash chain, versions, webhooks and state machine stay consistent only if nothing else writes. This is the single most important boundary. |
| 3 (!) | `at` is a DB default | **Generate `at` in app code, truncated to ms, and hash that exact value** | Postgres/Prisma round to ms on storage; a DB-generated or µs `at` makes `verifyChain` fail on healthy data. |
| 4 | `hash = sha256(prevHash + canonical({seq,type,actor,payload,at}))` | Hash one canonical object `{v:1, cmrId, seq, type, actor, payload, at, prevHash}` | Binds the event to its CMR (events can't be moved between chains), versions the format, avoids concatenation ambiguity. |
| 5 (!) | Hash chain proves tamper-evidence | State honestly: chain is tamper-**evident** against naive edits only. **Publish head hash (`headSeq`, `headHash`) in webhooks, receipt, PDF footer, `GET /cmrs/{id}`** | Anyone with DB write access can recompute the whole chain or truncate the tail; only an externally held head hash catches that. Costs ~5 lines, strengthens the legal-honesty principle. |
| 6 | Queues `extract, route-check, webhook, pdf` | Queues: **`extract`, `route`, `webhook`, `email`**. Render PDF synchronously | pdf-lib renders in ~100 ms; a queue adds a "PDF not ready" UI state for no benefit. |
| 7 | Webhook "up to 6 retries, 1 -> 32 min" | **App-controlled retry schedule** (`[60,120,240,480,960,1920]` s) driven by `WebhookDelivery`, not pg-boss `retryBackoff` | pg-boss backoff is exponential *with jitter*, so it will not match the documented schedule. Delivery row is the source of truth. |
| 8 (!) | `publicId` returned + `statusUrl` | Add unguessable **`statusToken`** (32 B) for polling/confirm; add `CmrRecord.captureKey @unique` (client UUID) for idempotent upload | `CMR-7F3K-92QD` is ~40 bits, a receipt number, not a capability. Confirm/edit endpoints need a real secret. Idempotency needs a stored key. |
| 9 | Module A: "every change creates a new version" | Add **mutable `CmrRecord.draft Json?`** working copy for the pickup wizard; versions are created at `prefill` and `pickup_completed`; signatures are immutable `FileRef`s + audit events as they happen | One version per wizard tap bloats versions and breaks offline merge (FR-A-07). Draft = documented exception to immutability; issued data stays immutable. |
| 10 | `reviewStatus` enum has no value for digital drafts | Add **`NONE`** (digital DRAFT/ISSUED) | Otherwise digital records appear in the "Needs review" inbox or need nulls everywhere. |
| 11 | Inbox filters on `flags Json` | Add **list-projection columns** on `CmrRecord`: `flagCodes String[]`, `consigneeName`, `deliveryCity`, `orderRef`, `capturedAt`, `decidedAt` (maintained by the kernel) | Fast inbox, free-text search, CSV export and KPI median without JSON-path SQL. |
| 12 | NFR-06 "re-encode server-side with sharp" vs Principle 2 "original never altered" | Browser canvas re-encode already strips EXIF. **Store client bytes verbatim; server only validates (sharp `metadata()`, magic bytes) and derives a transient resized copy for the model** | Resolves the contradiction: "original" = bytes received, hashed on receipt. Needs team sign-off. |
| 13 | Trigram matching "(trigram)" | Score in **pure TS** over a ±10-day candidate window (Dice/trigram in JS) | No `pg_trgm` migration, unit-testable, order set is tiny. |
| 14 | Route checker one pipeline | **Split `resolveRoute()` (IO, slow, cached) from `evaluateRoute()` (pure, instant)** and persist the countries segments | Transport date or transit override changes (Serbia flips on 2026-11-02!) re-evaluate in milliseconds without calling ORS. |
| 15 | `middleware.ts` / Prisma / Serwist assumed | **Next 16: `proxy.ts` (Node runtime), pin Prisma 7.x, check Serwist+Turbopack** (see §6 Version notes) | Current toolchain facts differ from training-era defaults. |

---

## 1. Standard Architecture

### System overview

```
 FIELD PWA (phone, no login)            OFFICE (desktop, cookie session)        DSV SYSTEMS
 ┌──────────────────────────┐           ┌───────────────────────────┐          ┌──────────────┐
 │ /s/[token]  scan flow    │           │ inbox / detail / orders   │          │ REST + Bearer│
 │ /c/[token]  Module A     │           │ QR codes / KPIs / export  │          │ webhooks in  │
 │ /v/[token]  verify       │           └─────────────┬─────────────┘          └──────▲───────┘
 │ IndexedDB offline queue  │                         │                                │
 └────────────┬─────────────┘                         │                                │
              │ multipart / JSON (Idempotency-Key)    │ RSC + route handlers           │ HMAC POST
═══════════════▼═══════════════════════════════════════▼════════════════════════════════│═══════
 DELIVERY LAYER (thin)   app/(field) app/(office) app/api/internal app/api/v1  defineRoute()
   resolves AccessContext -> Actor; zod-parses input; calls ONE service; serializes
 ──────────────────────────────────────────────────────────────────────────────────────│───────
 APPLICATION SERVICES (lib/*/service.ts, lib/jobs/handlers)                             │
   cmrService (WRITE KERNEL) · captureService · extractionPipeline · routeService ·     │
   signingService · webhookService · authService                                        │
 ──────────────────────────────────────────────────────────────────────────────────────│───────
 PURE DOMAIN (no IO, no prisma, no env, no Date.now): unit-tested first                 │
   cmr/schema (zod) · audit/{canonical,hash,chain} · validation/{rules,match,evaluate} ·│
   route/{rules,segments,simplify} · webhooks/sign · cmr/prefill · pdf/layout           │
 ──────────────────────────────────────────────────────────────────────────────────────│───────
 ADAPTERS (IO behind interfaces)                                                        │
   Storage(PostgresBlobStorage) · ExtractionClient(OpenRouter | Mock) ·                 │
   RouteProvider(ORS | Fixture) · Mailer(SMTP/Resend | Console) · jobs/boss             │
══════════════════════════════════════════════════════════════════════════════════════│═══════
 PostgreSQL (Frankfurt):  public.* (Prisma)  ·  pgboss.* (pg-boss)  ·  Blob (bytea)    │
   triggers: AuditEvent / CmrVersion / FileRef / Blob reject UPDATE, DELETE, TRUNCATE  │
 ──────────────────────────────────────────────────────────────────────────────────────│───────
 EXTERNAL: OpenRouter (vision LLM) · OpenRouteService · SMTP/Resend · DSV webhook URLs ◄┘
```

### Component responsibilities

| Component | Owns | Talks to | Must NOT |
|-----------|------|----------|----------|
| **Delivery layer** (route handlers, RSC pages) | Auth resolution, zod parsing, HTTP shape, i18n rendering | Services only | Contain business rules, call prisma for writes, read `process.env` ad hoc |
| **`cmrService` (write kernel)** | The only code that writes `CmrRecord`/`CmrVersion`/`AuditEvent`/`WebhookDelivery` and enqueues follow-up jobs | prisma tx, pure domain, `jobs/boss` | Make network calls inside its transaction |
| **`captureService`** | Paper intake: validate files, hash, store, create record (idempotent), enqueue `extract` | `Storage`, kernel | Call the model |
| **`extractionPipeline`** (job handler) | Load pages -> `ExtractionClient` -> normalize -> `validation` -> match -> `evaluate` -> kernel | `ExtractionClient`, `Storage`, kernel | Decide status itself (calls pure `evaluate()`) |
| **`validation/evaluate`** (pure) | Field rules, confidence calibration, order matching scorer, order comparison, flags, auto-approval decision | nothing | Touch DB |
| **`routeService`** | `resolveRoute()` w/ GeoCache + ORS + Natural Earth; calls pure `evaluateRoute()` | `RouteProvider`, prisma (cache only) | Hard-code countries |
| **`signingService`** | Capability-token checks, signature files, step application for Module A draft/issue/deliver | kernel, `pdf`, `Storage` | Bypass kernel |
| **`webhookService`** | Fan-out rows (inside kernel tx), dispatch job, HMAC signing, retry schedule | `fetch`, prisma | Re-serialize the body per attempt |
| **`audit` (pure)** | canonical JSON, `computeEventHash`, `verifyChain(events, versions, files)` | nothing | Know about prisma (a thin loader feeds it) |
| **Field PWA** | Capture, quality checks, preprocessing, IndexedDB queue, sync | `api/internal/*` | Trust local state over server state |
| **Office UI** | Review UX | RSC data loaders + `api/internal` mutations | Duplicate rules from `lib/validation` |

**Dependency rule (enforce with ESLint `no-restricted-imports`, ~10 min):**
`pure domain` imports only other pure modules + zod. `adapters` import pure types. `services` import pure + adapters + prisma. `delivery` imports services only. Nothing imports `delivery`.

---

## 2. Recommended Project Structure (delta from SPEC §6)

```
instrumentation.ts                 # starts pg-boss + workers (nodejs runtime only)
proxy.ts                           # (Next 16) coarse redirect for (office) only; NOT the auth boundary
app/(field)/{s,c,v}/[token]/...
app/(office)/...
app/api/internal/...               # captures, confirm, steps, sign, deliver, route-check
app/api/v1/...                     # external API (all via defineRoute)
lib/
  cmr/{schema.ts, prefill.ts, service.ts}      # service.ts = WRITE KERNEL (mutate())
  audit/{canonical.ts, hash.ts, chain.ts}      # pure
  validation/{rules.ts, match.ts, compare.ts, evaluate.ts}   # pure; evaluate = flags + decision
  extraction/{client.ts, openrouter.ts, mock.ts, prompt.ts, normalize.ts, pipeline.ts}
  route/{rules.ts, segments.ts, simplify.ts, resolve.ts, providers/{ors.ts,fixture.ts}}
  jobs/{boss.ts, start.ts, queues.ts, handlers/{extract,route,webhook,email}.ts}
  webhooks/{sign.ts, dispatch.ts, schedule.ts}
  storage/{index.ts, postgres.ts}
  auth/{office-session.ts, api-key.ts, capability.ts, dal.ts}  # dal = requireRole()/requireScope()
  api/{define-route.ts, schemas/, registry.ts}                 # zod -> handler + OpenAPI
  http/{idempotency.ts, rate-limit.ts, errors.ts}
  env.ts                                       # zod-validated env, single read point
  db.ts                                        # PrismaClient singleton (globalThis)
data/*.json  fixtures/  scripts/{make-fixture-cmrs,eval-extraction,tamper-demo,demo-reset}.ts
i18n/request.ts  messages/{en,de,nl,pl}.json   # cookie-based locale, NO locale URL prefix
```

**Rationale.**
- `lib/cmr/service.ts` as the kernel makes "who may write what" greppable: `grep -r "cmrRecord.update" lib app` must return only that file.
- `lib/env.ts` + `lib/api/define-route.ts` + `lib/auth/dal.ts` are the three cross-cutting seams to create **before** the first endpoint (avoids touching every handler later).
- next-intl **without locale-prefixed routing** (cookie/Accept-Language -> `i18n/request.ts`): QR codes and share links stay `/s/{token}` forever and no i18n middleware is needed. Supported by next-intl "without i18n routing" setup (MEDIUM; docs page confirmed existence, cookie code not re-read).

---

## 3. Architectural Patterns

### Pattern 1: Single write path (mutation kernel)

**What:** Every state change is `mutate(cmrId, actor, fn)` -> one Prisma interactive transaction that (1) locks the `CmrRecord` row, (2) lets pure code compute the change, (3) writes version + audit event(s) + projection columns + webhook delivery rows, (4) enqueues follow-up jobs via `fromPrisma(tx)`.
**When:** Always. Module A and B differ only in *intake* and *lifecycle*, not in how they persist.
**Trade-offs:** Slight ceremony; in exchange the hash chain, state machine, webhooks and projection can never disagree.

```ts
// lib/cmr/service.ts (sketch)
export async function mutate<T>(cmrId: string, actor: Actor,
  fn: (rec: LockedCmr, tx: Tx) => Promise<Change>): Promise<T> {
  return withRetry(() => prisma.$transaction(async (tx) => {
    // 1. serialize ALL writers of this CMR (versions, events, state)
    const [rec] = await tx.$queryRaw<LockedCmr[]>`
      SELECT * FROM "CmrRecord" WHERE id = ${cmrId} FOR UPDATE`;
    // 2. pure decision. NO network here: it holds the row lock.
    const change = await fn(rec, tx);
    // 3. version (if any) + events + projection + outbox, in order
    const events = await appendEvents(tx, rec, change.events, now());   // see Pattern 2
    if (change.newVersion) await insertVersion(tx, rec, change.newVersion);
    await updateProjection(tx, rec, change);                            // flagCodes, status, decidedAt...
    for (const d of await fanOutWebhooks(tx, rec, change.webhookEvents, events.head)) {
      await boss.send('webhook', { deliveryId: d.id }, { db: fromPrisma(tx) });
    }
    for (const j of change.jobs) await boss.send(j.queue, j.data, { db: fromPrisma(tx), ...j.opts });
    return change.result as T;
  }, { timeout: 15_000, maxWait: 5_000 }), { retryOn: ['40001', '40P01', '23505'], max: 3 });
}
```

`fromPrisma(tx)` is pg-boss's documented Prisma adapter (requires Prisma v7+ with `@prisma/adapter-pg`): the job insert commits or rolls back **with** your writes. That gives a **transactional outbox for free**: a record can never be approved without its webhook/job existing, and vice versa. (HIGH, pgboss.io/api/adapters.)

### Pattern 2: Concurrency-safe hash chain

**What:** Serialize per-CMR with a row lock on the parent, compute hash from app-generated values, rely on the unique constraint as the backstop, verify with a pure function.

```ts
// inside mutate(), after the CmrRecord row lock
async function appendEvents(tx, rec, evts, at /* Date, ms-truncated, from app clock */) {
  const last = await tx.auditEvent.findFirst({ where: { cmrId: rec.id }, orderBy: { seq: 'desc' } });
  let prevHash = last?.hash ?? 'GENESIS', seq = last?.seq ?? 0;
  for (const e of evts) {
    seq += 1;
    const body = normalize({ v: 1, cmrId: rec.id, seq, type: e.type, actor: e.actor,
                             payload: e.payload, at: at.toISOString(), prevHash }); // JSON round-trip!
    const hash = sha256Hex(canonicalize(body));                                     // RFC 8785 JCS
    await tx.auditEvent.create({ data: { cmrId: rec.id, seq, type: e.type, actor: e.actor,
                                         payload: e.payload, at, prevHash, hash } });
    prevHash = hash;
  }
  return { head: { seq, hash: prevHash } };
}
```

Why this and not "`FOR UPDATE` on the last event":
- Empty chain: nothing to lock -> two concurrent first events both try `seq=1`.
- Non-empty chain, READ COMMITTED: T2 waits on the last row, T1 inserts `seq+1` and commits *without modifying the locked row*, T2 resumes with the stale "last" and collides on `@@unique([cmrId, seq])`. Safe (no fork) but T2 fails instead of waiting.
- Parent-row lock avoids both, also guards `currentVersion`, review status transitions, and idempotent replays.
- Alternative of equal strength: `SELECT pg_advisory_xact_lock(hashtextextended(${cmrId}, 0))` (no parent row required). Prefer the parent-row lock since the kernel needs the row anyway.

Details that make `verifyChain` reliable (these are the usual silent failures):
1. **`normalize()` = `JSON.parse(JSON.stringify(x))`** before hashing *and* storing, so `undefined`, `Date`, `-0` can't make hashed != stored. Reject `NaN`/`Infinity`/`\u0000` in strings (jsonb rejects NUL).
2. **`at` from the app clock, ms precision**, stored and hashed as the same ISO string. Never `@default(now())` for hashed columns.
3. Use an RFC 8785 JCS library (`canonicalize`) rather than hand-rolled sorting (number formatting, unicode).
4. `verifyChain(events, versions, files)` is **pure**: checks seq contiguity (no gaps), `prevHash` links, recomputed hashes, every version `dataHash` recomputed and referenced by an event payload, every file sha256 recomputed from bytes and referenced. A loader feeds it; the demo's `/verify` and `tamper-demo.ts` both call it.
5. **Acceptance test for the design:** `Promise.all` of 20 `mutate()` calls on one CMR (and 20 creates racing on one `captureKey`) -> seqs are exactly 1..N, `verifyChain` valid, no unhandled errors.
6. Tail truncation is undetectable from inside the DB: return `headSeq/headHash` in the receipt (QR link page), PDF footer, `GET /cmrs/{id}` and webhook payloads so the other side can compare.

### Pattern 3: DB-enforced immutability (triggers) and its operational consequences

```sql
-- migration created with: prisma migrate dev --create-only, then edit the SQL (documented Prisma flow)
CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed (append-only)', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END $$;

-- repeat for "AuditEvent", "CmrVersion", "FileRef", "Blob"
CREATE TRIGGER auditevent_no_mutate BEFORE UPDATE OR DELETE ON "AuditEvent"
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER auditevent_no_truncate BEFORE TRUNCATE ON "AuditEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
```

Consequences to design for **now** (each one bites in week 2 otherwise):
- **No `onDelete: Cascade`** from `CmrRecord` to these tables; deleting a CMR is not a supported operation (matches the retention job being a disabled stub).
- **Tests and demo reset cannot `TRUNCATE`/`deleteMany`.** Integration tests: create fresh records with unique ids per test, never clean up (use a throwaway `cmr_test` DB rebuilt by `prisma migrate reset` in global setup). `scripts/demo-reset.ts`: in one tx run `ALTER TABLE ... DISABLE TRIGGER USER`, truncate, `ENABLE TRIGGER USER`; gate behind `ALLOW_DEMO_RESET=true`.
- **`tamper-demo.ts`** uses the same `DISABLE TRIGGER USER` / edit / `ENABLE` dance as the table owner. Do **not** use `session_replication_role = replica` (needs superuser; Render's DB user is not one - MEDIUM).
- Triggers are a guard against application bugs, not against a DB owner. Say so in `docs/PRIVACY.md`/verify page copy. Optional hardening (LOW value for a prototype): separate runtime role with only `INSERT, SELECT` on these tables.
- Mutable by design (not triggered): `CmrRecord` (projection: status, flags, flagCodes, currentVersion, draft), `ShareLink`, `WebhookDelivery`, `GeoCache`. Every projection change that matters is *also* an audit event (`flag_added`, `approved`, ...).

### Pattern 4: pg-boss inside Next.js (instrumentation, HMR, Render)

Facts (HIGH unless marked): pg-boss 12.x is ESM-only, needs Node >= 22.12 and PostgreSQL >= 13, exports `{ PgBoss }`, requires `createQueue()` (idempotent), handlers receive an **array** of jobs, and an `'error'` listener is mandatory (without one the process exits). It is "multi-master compatible" and uses `SKIP LOCKED`, so duplicate worker registrations cannot double-process a job. Next's `register()` runs once per server start in every runtime, so guard on `NEXT_RUNTIME`.

```ts
// instrumentation.ts
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;   // MEDIUM: defensive
  if (process.env.RUN_WORKERS === 'false') return;                   // seam for a future Render worker service
  const { startWorkers } = await import('./lib/jobs/start');
  await startWorkers().catch((e) => console.error('worker start failed', e)); // never block boot forever
}

// lib/jobs/boss.ts - survives HMR re-evaluation and is shared by route handlers + workers
import { PgBoss } from 'pg-boss';
const g = globalThis as unknown as { __boss?: Promise<PgBoss> };
export function getBoss() {
  g.__boss ??= (async () => {
    const boss = new PgBoss({ connectionString: env.DATABASE_URL, max: 5 });
    boss.on('error', (e) => log.error({ e }, 'pg-boss'));
    await boss.start();                                   // installs/migrates schema "pgboss"
    for (const q of QUEUES) await boss.createQueue(q.name, q.options);
    return boss;
  })().catch((e) => { g.__boss = undefined; throw e; });  // allow retry after failure
  return g.__boss;
}
```

```ts
// lib/jobs/start.ts
export async function startWorkers() {
  const boss = await getBoss();
  await boss.work('extract', { pollingIntervalSeconds: 1, localConcurrency: 2, includeMetadata: true }, ([job]) => handleExtract(job));
  await boss.work('route',   { pollingIntervalSeconds: 2 }, ([job]) => handleRoute(job));
  await boss.work('webhook', { pollingIntervalSeconds: 2, localConcurrency: 4 }, ([job]) => handleWebhook(job));
  await boss.work('email',   { pollingIntervalSeconds: 5 }, ([job]) => handleEmail(job));
}
```

Rules:
- **One `getBoss()` for both producing and consuming.** Route handlers enqueue through the same promise (and pass `db: fromPrisma(tx)` inside the kernel). Don't build a second `PgBoss` per route handler.
- **Dev duplicates:** `globalThis` guard prevents a second `start()` on HMR; even if one slips through, `SKIP LOCKED` means no double processing, only extra connections. Worker handler code is captured at registration, so **edits to handlers need a dev-server restart** (or have `work()` callbacks `await import()` the handler lazily; HMR behaviour of that is untested - LOW).
- **Connections:** pg-boss `max` default 10 + Prisma pool; set pg-boss `max: 5`, Prisma adapter pool ~10, and check the Render plan's connection cap (MEDIUM).
- **pg-boss schema is separate (`pgboss`)**; Prisma only manages `public`, so no migration drift. `next.config`: add `serverExternalPackages: ['pg-boss']` if Turbopack tries to bundle the ESM package (defensive; verify in the day-1 spike).
- **Job timeouts and crash recovery:** default `expireInSeconds` is 900 s - a job killed by a Render redeploy would sit "active" for 15 minutes. Set `expireInSeconds: 90` on `extract`, `30` on `webhook`. Use `job.signal` to abort the OpenRouter `fetch`.
- **Idempotent handlers:** first thing in each handler (inside `mutate`) re-check state ("already extracted? return"). pg-boss gives at-least-once.
- **Render:** needs a paid always-on web instance; free instances spin down, which stops workers, polling and webhook retries (MEDIUM, widely documented). Deploys briefly overlap two instances - safe because of `SKIP LOCKED`. Run `prisma migrate deploy` before start (`preDeployCommand` if available on the plan, else in the start command) so pg-boss and Prisma never race on a half-migrated DB.
- **Seam for later:** `lib/jobs/start.ts` is importable from a `worker.ts` entry, so moving workers to a Render background worker is `RUN_WORKERS=false` on web + one new service. Don't build it now.
- Never use `after()`/fire-and-forget for extraction: not durable, dies with the process.

### Pattern 5: Extraction pipeline = model call (impure) + deterministic post-processing (pure)

```
 POST /api/internal/captures ──► captureService (idempotent) ──► mutate(): CAPTURED,
        │                                                        event 'captured', enqueue extract
        ▼ 201/200 {publicId, statusToken, statusUrl}
 [extract job]
   a. tx-less: load pages (Storage) -> derive resized copies (sharp, transient, tier by job.retryCount)
   b. ExtractionClient.extract()         ◄── only impure/slow step; timeout 45 s, abort via job.signal
   c. persist raw output (UPDATE CmrRecord.extraction)  -> a retry after step d failure skips (b)
   d. PURE: parseLenient(zod) -> normalize -> fieldRules (cap conf 0.3) -> calibrate min(model, rule)
            -> matchOrder -> compareToOrder (cap 0.5) -> evaluate() = {flags, decision}
   e. mutate(): v1 'extracted' + events (extracted, matched, flag_added...) + status + webhooks
   f. enqueue 'route' (info only, never blocks the decision; FR-B-21)
```

**Status model.** SPEC's `reviewStatus` is for humans; the phone also needs a pipeline step. Keep `stage`/`reviewStatus` as in SPEC and add `pipelineState` (`QUEUED | EXTRACTING | EXTRACTED | FAILED`), exposed by the polling endpoint.

```
reviewStatus (paper):
  PROCESSING ──extract ok──► evaluate() ──► APPROVED   (system, FR-B-20)
      │                                 └─► NEEDS_REVIEW
      └─extract failed twice─► NEEDS_REVIEW + flag EXTRACTION_FAILED  (FR-B-12)
  NEEDS_REVIEW ──clerk──► APPROVED | REJECTED         (sticky: never auto-changed afterwards)
  NEEDS_REVIEW/APPROVED(by system) ──user confirm / office edit──► new version ──► re-evaluate()
reviewStatus (digital): NONE (DRAFT, ISSUED) ──deliver──► evaluate() ──► APPROVED | NEEDS_REVIEW
```
Transitions live in one pure `canTransition(from, to, actor.kind)` table; the kernel rejects anything else. **`evaluate()` runs on every new version** (extracted, user_confirmed, office_edit, delivered) so the "user confirmed -> may now auto-approve" and "edit introduced a mismatch" cases need no special code. Clerk decisions are sticky (open question #11).

**ExtractionClient abstraction**

```ts
export interface ExtractionClient {
  extract(i: { pages: { bytes: Uint8Array; mime: string; name?: string }[];
               moment: CaptureMoment; orderRefRegex: string; signal: AbortSignal;
               attempt: number }): Promise<ExtractionResult>;
}
export type ExtractionResult = { raw: unknown; model: string; tokens?: {in:number;out:number}; latencyMs: number };
// factory: EXTRACTION_MODE=live -> OpenRouterClient ; mock -> MockClient
```
- **Tool schema generated from the §8 zod schema with `z.toJSONSchema()` (zod 4 built-in)** - single source of truth for prompt tool, validation and OpenAPI. Parse the model output *leniently* (missing leaf -> `{value:null, confidence:0, source:'absent'}`), record schema violations; only an unparseable top level triggers FR-B-12.
- **Mock keyed by original filename**, not by hash: client preprocessing/re-encoding changes bytes. Preserve `File.name` through preprocessing (`new File([blob], original.name)`) and send it per page; `MockClient` loads `fixtures/cmr-images/<basename>.expected.json`. Unknown name -> all-null/low-confidence result (exercises the unreadable path). Optional `<basename>.mock.json` for `{latencyMs, fail: 'timeout'|'schema'}` so retry/failure paths are testable without a key. Mock must still return `raw` in the same shape as live so steps d-f are identical in both modes.
- `scripts/eval-extraction.ts` uses the *live* client + the same pure steps d, then diffs against `*.expected.json`. Since the user has no OpenRouter key yet, live code ships in Phase 1 (small) but is only exercised in Phase 4.
- Final failure handling: on the last attempt (`job.retryCount >= retryLimit`) the handler catches, writes `EXTRACTION_FAILED` through the kernel and **returns** (job completes), rather than relying on dead-letter plumbing. Retry once (`retryLimit: 1`) at a lower resolution tier (FR-B-12).
- OpenRouter specifics (forced `tool_choice`, `image_url` data URIs, provider data-collection/ZDR preferences from NFR-07) belong behind this interface; verify in STACK research (LOW here).
- Re-processing: because raw output is stored, a `reevaluate(cmrId)` script can re-run steps d-e after a rules change without paying for the model.

### Pattern 6: Offline queue + idempotent upload

Client (IndexedDB via `idb`; MEDIUM that this is the lightest correct choice):
```
captures: { id: uuid (= captureKey), status: QUEUED|UPLOADING|UPLOADED|FAILED, pages: Blob[], pageSha256: string[],
            moment, actor, orderHint?, geo?, qualityOverrides[], attempts, nextAttemptAt, serverRef?: {publicId, statusToken} }
```
- Sync triggers (all call the same `drain()`): app open, `visibilitychange` -> visible, `online` event, timer with exponential backoff + jitter, and Background Sync as progressive enhancement (Chrome Android only; iOS Safari has none, FR-B-08). Treat `navigator.onLine` as a hint only; **fetch failure is the truth**.
- One multipart POST per capture with header `Idempotency-Key: <uuid>`, per-page sha256 in the form, 60 s `AbortController`. One request (not chunked) is enough: 1-4 JPEGs after FR-B-07 (long side <= 2400 px, q 0.85) are roughly 0.3-1.5 MB each.
- Server: `INSERT ... captureKey` guarded by the unique constraint; on conflict (`23505`) **select and return the existing** `{publicId, statusToken}` with 200 (replay) vs 201 (new). Two parallel retries are safe. Server recomputes sha256 per page; mismatch -> 422 so the client re-sends (guards against truncated uploads on weak signal).
- Exclude `/api/internal/captures` from `proxy.ts` matchers (Next proxy buffers request bodies with a ~10 MB default limit - MEDIUM; the proxy shouldn't touch uploads anyway).
- iOS caveat: Safari may evict script-writable storage for sites not added to the home screen after ~7 days of non-use (MEDIUM). Call `navigator.storage.persist()`, show "queued" prominently, and show the receipt number **only after** server acknowledgement.
- Confirm/sign/step endpoints are idempotent via `baseVersion` (optimistic concurrency): same request twice -> 409 with current state, UI re-syncs.

### Pattern 7: Webhook dispatcher (outbox -> HMAC -> app-controlled retries)

- **Fan-out inside the kernel tx:** for each active `WebhookSubscription` matching the event, insert `WebhookDelivery{ payload: <final serialized JSON string>, attempts: 0 }` and `boss.send('webhook', {deliveryId}, {db: fromPrisma(tx)})`.
- **Handler:** load delivery -> build header `X-CMR-Signature: t=<now>,v1=<hex hmac_sha256(secret, t + "." + bodyString)>` using the **stored body string** (never re-`JSON.stringify`; the receiver verifies bytes) -> `fetch` with 10 s timeout, `redirect: 'manual'` -> 2xx: set `deliveredAt`. Else: `attempts++`, `lastStatus`; if `attempts <= 6` enqueue the next attempt with `startAfter: [60,120,240,480,960,1920][attempts-1]` seconds and **return normally** (job succeeded); else mark exhausted. Fresh `t` per attempt.
- Payload carries `id` (stable across retries; at-least-once -> receivers dedupe), `occurredAt`, `data{... headSeq, headHash}`. No ordering guarantee between events; document it.
- **Webhook secrets are stored plaintext** (HMAC needs them; unlike API keys which are sha256-hashed). Show once at creation. Acceptable for a prototype; note it.
- **SSRF guard** on subscription URL (https only in prod; reject private/loopback/link-local resolved IPs; allow `localhost` only when `NODE_ENV !== 'production'`).
- HMAC sign/verify is a pure function with a published test vector; ship a 10-line "verify in Node" snippet in the API docs.

### Pattern 8: Route checker = resolve (IO) | evaluate (pure)

```
resolveRoute(places) ──► { geometry(simplified), segments:[{iso2,km}], ferry, distanceKm, durationH, quality }
   ├ geocode (GeoCache, ORS) ─ route (ORS driving-hgv, cache 7 d) ─ sample 1 km ─ bbox index ─ PIP (Turf)
evaluateRoute({segments, start, end, transportDate, flags..., override}, data) ──► RouteCheckResult   (pure, ms)
```
- Persist the `segments` inside `RouteCheckResult` so a date change in the Module A pickup step, or a transit-chip edit (FR-R-04), calls only `evaluateRoute()`; no ORS call.
- **Start/end countries come from `Place.countryIso2`** (authoritative from order/extraction), not from polygon lookup; polygons only classify *transit*. Border-hugging roads (Rhine, Danube) create <2 km blips - exactly why the >= 2 km transit threshold exists. Keep it in data/config.
- Load Natural Earth lazily on first use and memoize on `globalThis` (50m file is several MB); read with `fs` from `process.cwd()/data` (don't use `output: 'standalone'` on Render, or add `outputFileTracingIncludes`).
- **`RouteProvider` interface with `ors` and `fixture` implementations** (same idea as ExtractionClient). Fixture provider replays recorded GeoJSON for the 10 seeded orders: it powers unit/e2e tests (no network, SPEC §20), pre-warms the demo, and is the fallback if ORS is down or rate-limited during the live demo. `GeoCache` pre-warm in `db:seed`.
- ORS failure policy: geocode fail -> `quality: 'countries_only'` (FR-R-01); route fail -> same + visible note. Never block issue on routing; verdict still comes from rules.
- Module A: enqueue `route` job at draft creation; banner shows "checking..." then result; completion writes `route_checked` via the kernel. Paper (FR-B-21): same job, info flags only.
- **Rules are data (principle 4):** `evaluateRoute(input, data)` takes the loaded JSON as an argument; tests inject frozen data. The Serbia pair (orders 100006/100007) is the regression test for "evaluate by transport date".

### Pattern 9: Capability access instead of accounts

| Surface | Credential | Resolved by | Actor |
|---------|-----------|-------------|-------|
| `/s/[token]` | `CaptureLink.token` | `requireCaptureLink(token)` | `field_user` (typed name + deviceId from body) |
| `/c/[token]`, `/v/[token]` | `ShareLink.token` + scope (`VIEW`, `DRIVER_EDIT`, `SIGN_SENDER`, `SIGN_CONSIGNEE`) | `requireScope(token, scope)` | `field_user` |
| capture status/confirm | `statusToken` | `requireStatusToken()` | `field_user` |
| `(office)` | signed cookie (HMAC/JWT with `SESSION_SECRET`) | `requireRole('clerk'|'admin')` | `office_user` |
| `/api/v1` | `Bearer` sha256-hashed key | `withApiKey()` | `api_client` |

- Authorization is checked in **`lib/auth/dal.ts` inside every handler/page** (data-access layer), not only in `proxy.ts`. Proxy/middleware is a redirect convenience (a lesson from the 2025 Next middleware auth-bypass CVE; HIGH that this is the recommended pattern).
- Services take an `Actor` argument and never read the request. This keeps `api_client` and `office_user` approvals identical in the audit log and makes services testable.
- Files are immutable, so serve with `ETag: <sha256>` and `Cache-Control: private, max-age=31536000, immutable`; always set `Content-Type` from the stored mime plus `X-Content-Type-Options: nosniff`. Never `include` `Blob.data` in list queries (select explicitly).
- Rate limiting: an in-memory token bucket is acceptable for the single-instance deployment; note it breaks on scale-out.

### Pattern 10: One zod definition -> validation -> handler -> OpenAPI

`defineRoute({ method, path, auth, query?, body?, response, handler })` parses input, runs auth, maps errors to `{error:{code,message,details}}`, and registers the schemas with `@asteasolutions/zod-to-openapi` (v9 needs zod 4). `/api/v1/openapi.json` is generated from the registry, so docs cannot drift. Build the wrapper in Phase 1 and use it for `api/internal` too; `api/v1` in Phase 2 then costs only schemas.

---

## 4. Data Flow

### Flow A - Paper POD (the core value path)
```
phone: capture -> quality check -> preprocess -> IndexedDB(QUEUED)
   -> POST /api/internal/captures (Idempotency-Key)           [captureService]
        store Blob+FileRef(sha256) ; mutate(): record CAPTURED/PROCESSING, event 'captured', job extract
   <- {publicId, statusToken}                                  (phone shows "sending", polls every 2 s)
worker 'extract': model -> pure post-process -> mutate(): v1, events, flags, status, webhooks, job route
   -> APPROVED  (webhook cmr.extracted + cmr.approved)  or  NEEDS_REVIEW (cmr.needs_review)
phone: sees EXTRACTED -> confirm screen (key fields) -> POST confirm {baseVersion, edits}
   -> mutate(): v2 'user_confirmed', event 'confirmed', evaluate() again
phone: receipt (publicId + QR to /v/{viewToken}) ;  office inbox: row appears/updates (refresh 15 s)
```
### Flow B - Digital CMR (Module A)
```
office/API: create from order -> mutate(): v1 'prefill', DRAFT, draft=prefill, job route
driver /c/{token}: steps -> PATCH draft (baseVersion) ; signatures -> FileRef + events signed_*
issue -> mutate(): v 'pickup_completed' (snapshot of draft), event 'issued', PDF rendered sync -> FileRef(PDF)+event pdf_generated, webhook cmr.issued
share: QR (/v/..) | email job | print (browser)
deliver (driver phone or SIGN_CONSIGNEE link) -> mutate(): v 'delivered', event 'delivered', evaluate() -> APPROVED/NEEDS_REVIEW, webhook cmr.delivered (+cmr.approved)
```
### Flow C - Integrity check
```
GET /v/{token} or /cmrs/{id}/verify -> load events+versions+files(+bytes) -> pure verifyChain() -> {valid, brokenAtSeq, versionsValid, filesValid, head}
```
### Flow D - Webhook
```
kernel tx commit -> pg-boss 'webhook' -> POST subscriber (HMAC) -> 2xx ✓ | else schedule next attempt (60..1920 s)
```

---

## 5. Build Order (dependency-driven, vertical slices)

### Dependency graph
```
env/db/defineRoute/auth-dal ─┐
cmr/schema (zod, §8) ────────┼─► audit pure (canonical, hash, verifyChain) ─► Prisma schema + triggers
                             │                                                       │
data/*.json ─► route/rules (pure) ──────────────────────────────┐                  ▼
validation pure (rules, match, compare, evaluate) ─────────────┐ │        cmr/service.ts  (WRITE KERNEL)
fixtures generator (min set) ─► MockExtractionClient ───────┐   │ │            │   ▲
                                                            ▼   ▼ ▼            ▼   │
Storage(Postgres) ─► captureService ─► jobs/boss ─► extractionPipeline ─► office inbox/detail ─► /v verify
                                                            │
                          [kernel already emits webhook rows] ─► Phase 2 dispatcher + API
route resolve (ORS/fixture) ─► Phase 3 Module A banner      prefill+draft+signing+pdf ─► Phase 3
```
**Critical path:** `schema -> audit pure -> Prisma+triggers -> kernel -> (storage, jobs) -> extraction -> office detail`. Everything else hangs off it. Hence Phase 1 must contain the kernel and one complete slice through it.

**Things that look optional but are on the critical path:** the **fixture generator** (mock extraction, e2e, eval, demo all need images + `expected.json`; start with 3 variants for order 100002: clean POD, no box-24 signature, delivery reservations), and **`defineRoute` + `dal` + `env`**.

### Recommended phases (4 coarse phases, ~1 plan each)

**Phase 1 - Kernel + Module B walking skeleton, deployed** (SPEC M0 + M1 + M2 + M3 + minimal M4)
- Scaffold, CI, `render.yaml`; Prisma schema + immutability triggers; zod §8; canonical/chain/verify (+concurrency test); kernel; Storage; pg-boss bootstrap; ExtractionClient (mock + live code); validation/matching/evaluate (pure, tested); upload endpoint (idempotent); field PWA (capture, quality, preprocess, IndexedDB queue, confirm, POD hint, receipt); minimal office (login, inbox, detail with versions + audit, approve/reject); `/v/{token}`; `tamper-demo.ts`; seed 10 orders; webhook rows emitted by the kernel (no dispatcher yet); i18n keys from the first component (EN only filled).
- **Deploy to Render at the end of this phase**, not in the last days: it de-risks pg-boss-on-Render, trigger privileges, bytea sizes, migrations ordering.
- Covers: FR-B-01..20, FR-T-01..06, FR-O-01..03, FR-O-05 (token seeded; UI later). Demo steps 2, 3, 5 (verify/tamper) work.
- Avoids: rewrite of write path (#1/#2), hash/`at` precision bugs (#3), idempotency retrofits (#8).

**Phase 2 - Office completeness, route checker, external API** (rest of M4 + M5 + M7)
- Pure rules engine + countries-crossed (tests first; fixtures of 3 GeoJSON routes); ORS + Fixture providers; GeoCache; map + banner component (exported for Phase 3); transit overrides.
- Orders page, capture QR codes page (4-language A4), KPIs (projection columns), CSV, office inline edit (`office_edit` versions), paper cover PDF.
- `api/v1` endpoints via `defineRoute`, API keys, webhook subscriptions + dispatcher, OpenAPI + docs UI.
- Covers: FR-R-01..07, FR-O-04..07, FR-API-01..05. Demo steps 4 (partially, banner), 5, 6.
- Pure rules engine can be the **first task** of this phase (or the last of Phase 1 if time allows).

**Phase 3 - Module A** (M6)
- Prefill, draft + wizard (paper grid, guided steps), signature_pad, issue, PDF (IRU grid), QR, email job, print, consignee signing link, delivery -> `evaluate()`; e2e scenario 3.
- Covers: FR-A-01..08, FR-P-01..02. Needs: kernel (P1), banner + route (P2), webhooks (P2, `cmr.issued/delivered`).

**Phase 4 - Live extraction, hardening, demo** (M8)
- Run the real OpenRouter path when the key arrives: prompt tuning, `pnpm eval:extract`, calibration thresholds, expand fixtures (legacy 24-box, handwriting); remaining translations (DE/NL/PL), Serwist/PWA polish, CSP/headers, rate limits, full Playwright suite, demo reset script, Render final, `docs/PRIVACY.md`.

*If the schedule compresses to 3 phases:* merge Phase 4's non-AI items into Phases 1-3 as "definition of done" (CSP, rate limits, translations) and keep only "live extraction tuning + demo rehearsal" as the final days. Do **not** merge Phase 1 and 2: Phase 1 is the correctness foundation and should stay isolated.

### Day-1 spikes (time-boxed, each <= 2 h, before building on them)
1. **Next 16 + Turbopack + pg-boss 12 (ESM) + Prisma 7 adapter-pg**: `register()` starts boss, a route handler enqueues via `fromPrisma(tx)`, a worker logs. Confirms bundling, `serverExternalPackages`, HMR guard.
2. **Concurrency kernel**: `mutate()` x20 parallel, `verifyChain` valid (the Pattern 2 acceptance test).
3. **Render deploy of the skeleton** with Frankfurt Postgres: triggers + pg-boss schema create + worker running.
4. **iPhone Safari**: `<input capture>` + IndexedDB blob + offline -> online drain.
5. **Serwist with Turbopack** (see Version notes).

---

## 6. Version / toolchain notes (verified 2026-11-02 via npm registry and docs)

| Item | Finding | Confidence |
|------|---------|------------|
| Next.js | `16.4.4` is current. Turbopack default for dev and build. **`middleware` is renamed `proxy`** (Node runtime only; keep `middleware.ts` only if you need edge). next-intl without routing needs no middleware at all. | HIGH |
| Prisma | npm `latest` tag points to `8.0.0-rc.29`; stable `7.10.1`. **Pin `7.x`** deliberately. v7 needs a driver adapter (`@prisma/adapter-pg`), `prisma.config.ts`, and generator `prisma-client` with an explicit `output`. pg-boss's `fromPrisma` requires Prisma v7+. | HIGH (versions), HIGH (adapter requirement) |
| pg-boss | `12.38.0`, ESM, Node >= 22.12, PG >= 13. Use Node 22 in `.nvmrc`, CI and Render (`NODE_VERSION`). | HIGH |
| zod | `4.6.7`; `z.toJSONSchema()` built in; `zod-to-openapi` 9.x peers on zod 4. Use zod 4 everywhere. | HIGH |
| Serwist | Official Turbopack guide exists (`@serwist/turbopack` + `esbuild`, route handler with `createSerwistRoute`). Community reports say dev mode may be disabled/warn; no source explicitly confirms Next 16 end-to-end. **Spike it; fallback is `next build --webpack` with `@serwist/next`, or a hand-written minimal service worker** (shell cache for `/s/*`, `/c/*`). | LOW-MEDIUM |

---

## 7. Anti-Patterns

| Anti-pattern | Why it's wrong here | Do instead |
|--------------|---------------------|------------|
| Writing `prisma.cmrRecord.update` from handlers/workers | Bypasses chain, projection, webhooks; races on versions | Only `cmrService.mutate()` |
| Network calls (LLM, ORS, SMTP, webhook `fetch`) inside the kernel transaction | Holds the CMR row lock for seconds; blocks the phone's confirm | Impure step first, persist raw result, then short tx |
| Locking "the last audit row" and calling it done | No row on first insert; waiters collide on unique key | Lock parent row / advisory lock + unique backstop |
| DB `now()` or `Date` objects inside hashed data | Precision/serialization drift breaks `verifyChain` on valid data | App-generated ms ISO string; JSON round-trip normalize |
| Retrying webhooks with pg-boss `retryBackoff` | Jittered, not the documented schedule; hides attempts from `WebhookDelivery` | App-controlled schedule, job returns success each time |
| Re-`JSON.stringify` body per webhook attempt | Receiver HMAC mismatch from key order/whitespace | Store and send the exact body string |
| Separate worker service / Redis / S3 "for later" | Rework with zero demo value in 2 weeks | Single process; keep seams (`RUN_WORKERS`, `Storage`, provider interfaces) |
| Auth only in `proxy.ts` | Single point of bypass | `requireRole/Scope` in every handler (DAL) |
| Trusting model confidence | Principle 3 | `min(model, rule)`, order-mismatch cap, key-field human confirm |
| Hard-coding BE/RS/EU lists or `transportDate = now` | Violates principle 4; Serbia flips 2026-11-02 | Data files + `transportDate` input everywhere |
| Locale in URL path | Breaks short stable QR/share URLs, needs middleware | Cookie/Accept-Language locale, no prefix |
| `TRUNCATE`/`deleteMany` in tests/seed | Triggers reject it | Unique ids per test, throwaway test DB, scripted `DISABLE TRIGGER` for demo reset |
| Model call + validation fused in one function | Can't re-run rules, can't mock, can't eval | Pure post-processing pipeline fed by stored `raw` |
| Per-tap versions in Module A wizard | Version spam, offline merge pain | `draft` working copy; version at issue |

---

## 8. Scaling Considerations (realistic, prototype-first)

| Concern | Demo / pilot (<1k CMR/day) | Growth | Notes |
|---------|-----------------------------|--------|-------|
| Compute | One Render web instance runs UI+API+workers | Set `RUN_WORKERS=false` on web, add one Render worker service (same image) | pg-boss is multi-master safe |
| Blobs | `bytea` in Postgres (1-4 images x ~1 MB) | `Storage` -> S3 (EU), keep sha256 in `FileRef` | Chain verification still works; add range streaming |
| First bottleneck | Extraction latency/cost (LLM), not DB | Concurrency cap per `localConcurrency`, provider rate limits | Log latency per call (NFR-08) |
| Second bottleneck | Postgres connections (Prisma pool + pg-boss + LISTEN) | PgBouncer for Prisma only; pg-boss on direct connection | |
| Inbox queries | Projection columns + indexes on `(reviewStatus, createdAt)`, GIN on `flagCodes` | Keyset pagination (already in API cursor) | |
| Rate limits / caches | In-memory | Move to Postgres/Redis | Single-instance assumption |

---

## 9. Integration Points

### External services

| Service | Pattern | Notes |
|---------|---------|-------|
| OpenRouter (vision) | `ExtractionClient` adapter; forced tool call; `AbortSignal` timeout 45 s | Model slug from `EXTRACTION_MODEL`; provider/ZDR preferences for NFR-07 (verify, LOW); log tokens and latency |
| OpenRouteService | `RouteProvider` adapter + `GeoCache` + 7-day route cache | Free-tier quotas are limited (verify in STACK); pre-warm seeded routes; fixture fallback |
| SMTP / Resend | `Mailer` adapter via `email` queue; `mailto:` fallback in UI | `ConsoleMailer` when unconfigured |
| DSV webhook receivers | Outbox -> `webhook` queue -> signed POST | SSRF guard, timeout, at-least-once |
| Natural Earth | Bundled GeoJSON, lazy memoized load | `ISO_A2_EH`; unit-test the Balkans corridor (BA/RS/ME/XK) for odd codes (LOW on Kosovo handling) |

### Internal boundaries

| Boundary | Communication | Notes |
|----------|---------------|-------|
| Delivery -> services | direct function call with `(actor, input)` | No request objects below delivery |
| Services -> kernel | `mutate()` callback returns a `Change` | Kernel is the only writer |
| Kernel -> jobs | `boss.send(..., {db: fromPrisma(tx)})` | Atomic with the write |
| Jobs -> services | handlers call the same services as HTTP | Idempotent, state-guarded |
| Pure domain <-> everything | plain data in/out | Unit tests are the contract |
| Module A <-> Module B | shared kernel, `evaluate()`, flags, PDF cover | Differ only in intake + lifecycle |

---

## 10. Open Decisions / SPEC gaps to resolve (ask the team early)

1. Module A draft storage: `CmrRecord.draft` (recommended) vs a version per step.
2. `reviewStatus = NONE` for digital pre-delivery records.
3. `statusToken` + `captureKey` columns (and `GET .../captures/{statusToken}` instead of `{publicId}`).
4. Original-image rule vs EXIF/re-encode (NFR-06 vs Principle 2): store client bytes verbatim, validate-only on server.
5. Hash formula adds `cmrId` and `v`; head hash published in receipt/webhooks/PDF footer.
6. Queue list without `pdf`; app-controlled webhook retry schedule.
7. Projection columns on `CmrRecord` (`flagCodes`, `consigneeName`, `deliveryCity`, `orderRef`, `capturedAt`, `decidedAt`).
8. Re-evaluation semantics: system approval may be revoked by a later user edit; a clerk decision is never auto-changed.
9. Phone-side state: add `pipelineState`; define what the confirm screen shows if the record was already auto-approved (recommended: still show confirm, adds `user_confirmed` version).
10. Pin Prisma `7.x`; Node 22 everywhere.
11. Serwist vs Turbopack outcome from the Day-1 spike (fallback: webpack build or hand-written SW).
12. Free-tier hosting is incompatible with in-process workers; budget for a paid Render instance + Postgres for the demo window.

---

## Sources

- pg-boss README (requirements, multi-master, SKIP LOCKED, Prisma adapter mention): https://github.com/timgit/pg-boss (HIGH)
- pg-boss Prisma adapter / `db` option / `fromPrisma(tx)` (requires Prisma v7+ with `@prisma/adapter-pg`): https://pgboss.io/api/adapters (HIGH)
- pg-boss constructor options (`supervise`, `schedule`, `migrate`, `max`, `registerInstance`): https://pgboss.io/api/constructor (HIGH)
- pg-boss `send()` options and defaults (`retryLimit`, `retryBackoff`, `expireInSeconds` 900, `startAfter`, `singletonKey`, `db`): https://pgboss.io/api/jobs (HIGH)
- pg-boss `work()` options, handler signature (array), abort `signal`, errors/retries: https://pgboss.io/api/workers (HIGH)
- pg-boss error event / `stop()` / `createQueue` idempotence (Context7, DeepWiki mirror): https://deepwiki.com/timgit/pg-boss (MEDIUM)
- Next.js instrumentation (`register()` once per server start, `NEXT_RUNTIME` gating): https://nextjs.org/docs/app/guides/instrumentation (HIGH, via Context7 `/vercel/next.js`)
- Next.js 16 upgrade guide (`middleware` -> `proxy`, Node runtime only, Turbopack default): https://nextjs.org/docs/app/guides/upgrading/version-16 (HIGH, via Context7)
- Prisma 7 driver adapter / `prisma-client` generator / `migrate dev --create-only` for custom SQL: https://www.prisma.io/docs (HIGH, via Context7 `/websites/prisma_io`)
- npm registry (2026-11-02): next 16.4.4, pg-boss 12.38.0 (engines node >=22.12.0), prisma dist-tags (`latest` 8.0.0-rc.29, `prev` 7.10.1), zod 4.6.7, @asteasolutions/zod-to-openapi 9.1.0 (peer zod ^4) (HIGH)
- next-intl without i18n routing: https://next-intl.dev/docs/getting-started/app-router/without-i18n-routing (MEDIUM)
- Serwist Turbopack guide: https://serwist.pages.dev/docs/next/turbo (MEDIUM; Next 16 compatibility unconfirmed)
- Hash-chain audit locking approaches (advisory lock / head-row serialization; unique-constraint backstop): https://appmaster.io/blog/tamper-evident-audit-trails-postgresql (LOW-MEDIUM; the READ COMMITTED reasoning in Pattern 2 is first-principles and should be proven by the concurrency test)

---
*Architecture research for: CMR digitalization prototype (Next.js + Postgres monolith)*
*Researched: 2026-11-02*
