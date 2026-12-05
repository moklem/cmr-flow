/**
 * Mutation kernel. This is the ONLY module allowed to create AuditEvent, CmrVersion, FileRef or
 * Blob rows, or to update CmrRecord (Pattern 1). Route handlers and workers call into here.
 */
import { fromPrisma } from 'pg-boss';
import type { ArrivalMeta } from '@/lib/arrivals/logic';
import { canonicalJson, dataHash, sha256Hex, toPlainJson } from '@/lib/audit/canonical';
import { GENESIS, hashEvent } from '@/lib/audit/hash';
import type { ChainActor, JsonValue } from '@/lib/audit/types';
import { SYSTEM_ACTOR, resolveActorRef, type ActorInput } from '@/lib/cmr/actors';
import { newPublicId, newToken, nowIso } from '@/lib/cmr/ids';
import { prisma } from '@/lib/db';
import type { CaptureMoment } from '@/generated/prisma/enums';
import { Prisma, type PrismaClient } from '@/generated/prisma/client';
import { ApiError } from '@/lib/api/errors';
import type { MutateCtx, MutateResult, MutationPlan, ProjectionPatch } from '@/lib/cmr/kernel-types';
import { autoApprovalViolation } from '@/lib/cmr/auto-approve-guard';
import { lockOrdersTx, recomputePodStatusTx } from '@/lib/cmr/pod-recompute';
import { env } from '@/lib/env';
import { getBoss } from '@/lib/jobs/boss';
import { QUEUES } from '@/lib/jobs/queues';
import { storage, type TxClient } from '@/lib/storage';
import { buildEventBase } from '@/lib/webhooks/events';
import { notifyDeliveries } from '@/lib/webhooks/enqueue';

const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;
const VIEW_LINK_DAYS = 365;
const MAX_ATTEMPTS = 3;

export type CreateCaptureInput = {
  captureKey: string;
  /** The capture link (a location) the capture came through; null when it came through an arrival. */
  captureLinkToken: string | null;
  /** The arrival (one truck visit) the capture came through; null for a capture link. */
  arrivalToken?: string | null;
  moment: CaptureMoment;
  actor: ActorInput;
  pages: { bytes: Uint8Array; mime: string; sha256: string; fileName?: string }[];
  meta: {
    qualityOverrides: { page: number; reason: string; metric?: number }[];
    /** The driver's claim (SPEC 24.5); stored with the typed name, never used as evidence. */
    attestation: { qualityOk: true; signed: true; moment: CaptureMoment; at: string };
    mockScenario?: string;
    orderHint?: string;
    /** Order, terminal and gate of the arrival; never the token. Decides the order link (SPEC 24.12). */
    arrival?: ArrivalMeta;
  };
};

export type CreateCmrResult = {
  created: boolean;
  record: { id: string; publicId: string; statusToken: string; viewToken: string };
  /** WebhookDelivery ids written in the transaction (empty for a replay). */
  deliveryIds: string[];
};

type HeadRef = { id: string; headSeq: number; headHash: string };

/**
 * Append hash-chained events to a CmrRecord inside an open transaction and move the head.
 * `at` is produced here with millisecond precision and the very same string is hashed and stored.
 */
export async function appendEventsTx(
  tx: TxClient,
  rec: HeadRef,
  actor: ChainActor,
  events: { type: string; payload: unknown; eventKey?: string; actor?: ChainActor }[],
  recordPatch: Prisma.CmrRecordUncheckedUpdateInput = {},
): Promise<{ headSeq: number; headHash: string }> {
  let seq = rec.headSeq;
  let prevHash = rec.headHash;
  for (const e of events) {
    seq += 1;
    const at = nowIso();
    const payload = toPlainJson(e.payload);
    const { canonical, hash } = hashEvent({
      v: 1,
      cmrId: rec.id,
      seq,
      type: e.type,
      actor: { ref: (e.actor ?? actor).ref, kind: (e.actor ?? actor).kind },
      payload,
      at,
      prevHash,
    });
    await tx.auditEvent.create({
      data: {
        cmrId: rec.id,
        seq,
        type: e.type,
        actor: { ref: (e.actor ?? actor).ref, kind: (e.actor ?? actor).kind },
        payload: payload as JsonValue as object,
        at: new Date(at),
        prevHash,
        hash,
        canonical,
        eventKey: e.eventKey ?? null,
      },
    });
    prevHash = hash;
  }
  await tx.cmrRecord.update({
    where: { id: rec.id },
    data: { ...recordPatch, headSeq: seq, headHash: prevHash },
  });
  return { headSeq: seq, headHash: prevHash };
}

function errCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const c = (err as { code: unknown }).code;
    return typeof c === 'string' ? c : undefined;
  }
  return undefined;
}

/** Prisma unique violation (P2002), write conflict (P2034) and raw Postgres 23505/40001/40P01. */
function isRetryable(err: unknown): boolean {
  const code = errCode(err);
  if (code && ['P2002', 'P2034', '23505', '40001', '40P01'].includes(code)) return true;
  const msg = err instanceof Error ? err.message : '';
  return /\b(23505|40001|40P01)\b/.test(msg);
}

async function existingResult(tx: TxClient, captureKey: string): Promise<CreateCmrResult | null> {
  const rec = await tx.cmrRecord.findUnique({
    where: { captureKey },
    select: { id: true, publicId: true, statusToken: true },
  });
  if (!rec) return null;
  const link = await tx.shareLink.findFirst({
    where: { cmrId: rec.id, scope: 'VIEW' },
    orderBy: { createdAt: 'asc' },
    select: { token: true },
  });
  return { created: false, record: { ...rec, viewToken: link?.token ?? '' }, deliveryIds: [] };
}

async function uniquePublicId(tx: TxClient): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const id = newPublicId();
    if (!(await tx.cmrRecord.findUnique({ where: { publicId: id }, select: { id: true } }))) return id;
  }
  throw new Error('could not allocate a unique publicId');
}

type OutboxState = Parameters<typeof buildEventBase>[0];

/**
 * The ONLY writer of WebhookDelivery rows (kernel guard, T-02-24). Used by createCmr (cmr.captured)
 * and mutate() (everything else), always inside the caller's transaction so the outbox row commits
 * or rolls back together with the audit event. The data is `{...callerData, ...eventBase}`: computed
 * keys win over the caller's data, caller extras (pageCount, flags, newFlags ...) survive. The base
 * is an allow-list, so no name, contact, attestation, extraction or token can ride along (T-02-23).
 * Returns the created delivery ids.
 */
async function writeOutboxTx(
  tx: TxClient,
  items: { event: string; data: unknown }[],
  state: OutboxState,
): Promise<string[]> {
  const ids: string[] = [];
  if (items.length === 0) return ids;
  const eventBase = buildEventBase(state);
  for (const w of items) {
    const subs = await tx.webhookSubscription.findMany({
      where: { active: true, events: { has: w.event } },
      select: { id: true },
    });
    if (subs.length === 0) continue;
    const data = { ...(toPlainJson(w.data) as Record<string, unknown>), ...eventBase };
    for (const sub of subs) {
      const body = JSON.stringify({ id: newToken(), type: w.event, occurredAt: nowIso(), data });
      const created = await tx.webhookDelivery.create({
        data: {
          subscriptionId: sub.id,
          event: w.event,
          cmrId: state.record.id,
          payload: data as Prisma.InputJsonValue,
          body,
          attempts: 0,
          nextAttemptAt: new Date(nowIso()),
        },
        select: { id: true },
      });
      ids.push(created.id);
    }
  }
  return ids;
}

/**
 * Create a PAPER CmrRecord from a capture: record, exact-bytes files, genesis event, VIEW share
 * link and the extract job, in one transaction. Idempotent by captureKey. No network calls inside.
 */
export async function createCmr(
  input: CreateCaptureInput,
  opts: {
    db?: PrismaClient;
    notify?: (ids: string[]) => void | Promise<void>;
    /** false: no extract job (the pitch archive seeder reads the record itself). Default true. */
    enqueue?: boolean;
  } = {},
): Promise<CreateCmrResult> {
  const db = opts.db ?? prisma;

  let lastErr: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      const result = await db.$transaction(async (tx) => {
        const existing = await existingResult(tx, input.captureKey);
        if (existing) return existing;

        const publicId = await uniquePublicId(tx);
        const statusToken = newToken();
        const viewToken = newToken();
        const capturedAt = new Date(nowIso());
        // The typed name goes into the mutable meta only. The hashed `captured` payload carries the
        // attestation without it, so a redaction request can erase the name (WR-04, SPEC 24.5).
        const metaAttestation = { ...input.meta.attestation, actorName: input.actor.label };

        // The unique captureKey insert comes first: a concurrent duplicate fails here, before any
        // blob is written.
        const rec = await tx.cmrRecord.create({
          data: {
            publicId,
            statusToken,
            captureKey: input.captureKey,
            captureLinkToken: input.captureLinkToken,
            arrivalToken: input.arrivalToken ?? null,
            origin: 'PAPER',
            captureMoment: input.moment,
            stage: 'CAPTURED',
            reviewStatus: 'PROCESSING',
            pipelineState: 'RECEIVED',
            capturedAt,
            // Same instant as the hashed capture time (normally the wall clock; the pitch archive's seed clock).
            createdAt: capturedAt,
            headSeq: 0,
            headHash: GENESIS,
            meta: toPlainJson({
              fileNames: input.pages.map((p) => p.fileName ?? null),
              qualityOverrides: input.meta.qualityOverrides,
              attestation: metaAttestation,
              mockScenario: input.meta.mockScenario,
              orderHint: input.meta.orderHint,
              arrival: input.meta.arrival,
            }) as object,
          },
          select: { id: true, headSeq: true, headHash: true },
        });

        const pagePayload: { page: number; sha256: string; bytes: number; mime: string }[] = [];
        for (const [i, p] of input.pages.entries()) {
          const sha256 = sha256Hex(p.bytes);
          if (sha256 !== p.sha256) throw new Error(`page ${i + 1}: sha256 does not match the received bytes`);
          const { blobId } = await storage.put(tx, p.bytes);
          await tx.fileRef.create({
            data: {
              cmrId: rec.id,
              kind: 'ORIGINAL_PAGE',
              page: i + 1,
              mime: p.mime,
              sha256,
              blobId,
              bytes: p.bytes.length,
            },
          });
          pagePayload.push({ page: i + 1, sha256, bytes: p.bytes.length, mime: p.mime });
        }

        const actor = await resolveActorRef(tx, input.actor);
        const head = await appendEventsTx(tx, rec, actor, [
          {
            type: 'captured',
            payload: {
              moment: input.moment,
              pages: pagePayload,
              qualityOverrides: input.meta.qualityOverrides,
              attestation: input.meta.attestation,
            },
          },
        ]);

        await tx.shareLink.create({
          data: {
            token: viewToken,
            cmrId: rec.id,
            scope: 'VIEW',
            expiresAt: new Date(Date.now() + VIEW_LINK_DAYS * 86_400_000),
          },
        });

        // cmr.captured goes through the same outbox helper as mutate(), in this transaction, so the
        // delivery and the genesis event commit or roll back together (T-02-25). Only the page count
        // is added: no attestation, typed name or file names (T-02-23).
        const deliveryIds = await writeOutboxTx(
          tx,
          [{ event: 'cmr.captured', data: { pageCount: input.pages.length } }],
          {
            record: {
              id: rec.id,
              publicId,
              reviewStatus: 'PROCESSING',
              stage: 'CAPTURED',
              orderId: null,
              origin: 'PAPER',
              captureMoment: input.moment,
              pipelineState: 'RECEIVED',
              flagCodes: [],
              headSeq: head.headSeq,
              headHash: head.headHash,
            },
            order: null,
          },
        );

        // Only a new record enqueues (a replay returned above). pg-boss is a process singleton that
        // instrumentation.ts starts at boot, so this normally resolves at once; if it cannot start,
        // the error rolls this transaction back and nothing is stored (WR-06).
        if (opts.enqueue !== false) {
          const boss = await getBoss();
          await boss.send(QUEUES.extract, { cmrId: rec.id }, { db: fromPrisma(tx), singletonKey: rec.id });
        }

        return { created: true, record: { id: rec.id, publicId, statusToken, viewToken }, deliveryIds };
      }, TX_OPTIONS);
      // After commit, best effort and never awaited (same as mutate()).
      if (result.deliveryIds.length > 0) {
        const notify = opts.notify ?? notifyDeliveries;
        void Promise.resolve()
          .then(() => notify(result.deliveryIds))
          .catch(() => undefined);
      }
      return result;
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err) || attempt === MAX_ATTEMPTS - 1) throw err;
    }
  }
  throw lastErr;
}

// ---------------------------------------------------------------------------
// mutate(): the general write path (D-13, FND-02)
// ---------------------------------------------------------------------------

/** Nullable JSON column: null clears it (SQL NULL), anything else is stored as plain JSON. */
function nullableJson(v: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return v === null || v === undefined ? Prisma.JsonNull : (toPlainJson(v) as Prisma.InputJsonValue);
}

function projectionData(p: ProjectionPatch | undefined): Prisma.CmrRecordUncheckedUpdateInput {
  if (!p) return {};
  const out: Prisma.CmrRecordUncheckedUpdateInput = {};
  if (p.reviewStatus !== undefined) out.reviewStatus = p.reviewStatus;
  if (p.pipelineState !== undefined) out.pipelineState = p.pipelineState;
  if (p.stage !== undefined) out.stage = p.stage;
  if (p.orderId !== undefined) out.orderId = p.orderId;
  if (p.matchStatus !== undefined) out.matchStatus = p.matchStatus;
  if (p.matchScore !== undefined) out.matchScore = p.matchScore;
  if (p.matchCandidates !== undefined) out.matchCandidates = nullableJson(p.matchCandidates);
  // flags is NOT NULL: clearing means an empty array
  if (p.flags !== undefined) out.flags = toPlainJson(p.flags ?? []) as Prisma.InputJsonValue;
  if (p.flagCodes !== undefined) out.flagCodes = p.flagCodes;
  if (p.consigneeName !== undefined) out.consigneeName = p.consigneeName;
  if (p.deliveryCity !== undefined) out.deliveryCity = p.deliveryCity;
  if (p.orderRef !== undefined) out.orderRef = p.orderRef;
  if (p.decidedAt !== undefined) out.decidedAt = p.decidedAt;
  if (p.decidedBy !== undefined) out.decidedBy = p.decidedBy;
  if (p.rejectReason !== undefined) out.rejectReason = p.rejectReason;
  if (p.extraction !== undefined) out.extraction = nullableJson(p.extraction);
  if (p.routeCheck !== undefined) out.routeCheck = nullableJson(p.routeCheck);
  if (p.routeVerdict !== undefined) out.routeVerdict = p.routeVerdict;
  return out;
}

/**
 * Every write after creation goes through here. In one transaction it
 *  1. locks the CmrRecord row (SELECT ... FOR UPDATE), which serializes all writers of one CMR so
 *     the hash chain cannot fork (@@unique([cmrId, seq]) is only the backstop),
 *  2. lets `fn` decide (pure decision code; it may read through ctx.tx but must not write),
 *  3. appends the version, the hash-chained events and the projection columns,
 *  4. writes webhook outbox rows and enqueues jobs (pg-boss shares the transaction).
 * No network I/O may happen inside `fn`: do model calls, mail and fetch before calling mutate().
 * With `opts.eventKey` a repeat call is a no-op that returns `replayed: true` (job retries).
 */
export async function mutate(
  cmrId: string,
  actorInput: ActorInput,
  fn: (ctx: MutateCtx) => Promise<MutationPlan | null> | MutationPlan | null,
  opts: { eventKey?: string; db?: PrismaClient; notify?: (ids: string[]) => void | Promise<void> } = {},
): Promise<MutateResult> {
  const db = opts.db ?? prisma;

  let lastErr: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      const result = await db.$transaction(async (tx): Promise<MutateResult> => {
        // Reset per attempt: a retried transaction must not report ids of a rolled-back attempt.
        const deliveryIds: string[] = [];
        // Row lock first. After the lock is granted, reads below see the latest committed state.
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "CmrRecord" WHERE id = ${cmrId} FOR UPDATE`;
        if (locked.length === 0) throw new ApiError(404, 'NOT_FOUND', 'Record not found');

        const record = await tx.cmrRecord.findUniqueOrThrow({ where: { id: cmrId } });

        // Idempotency check under the lock so two concurrent retries cannot both pass it.
        if (opts.eventKey) {
          const seen = await tx.auditEvent.findUnique({
            where: { eventKey: opts.eventKey },
            select: { id: true },
          });
          if (seen) {
            return {
              replayed: true,
              headSeq: record.headSeq,
              headHash: record.headHash,
              versionNo: record.currentVersion,
              deliveryIds: [],
            };
          }
        }

        const currentRow =
          record.currentVersion > 0
            ? await tx.cmrVersion.findUnique({
                where: { cmrId_versionNo: { cmrId, versionNo: record.currentVersion } },
                select: { versionNo: true, data: true },
              })
            : null;
        const current = currentRow
          ? { versionNo: currentRow.versionNo, data: currentRow.data as JsonValue }
          : null;

        const plan = await fn({ tx, record, current, now: new Date(nowIso()) });
        if (!plan) {
          return {
            replayed: false,
            noop: true,
            headSeq: record.headSeq,
            headHash: record.headHash,
            versionNo: record.currentVersion,
            deliveryIds: [],
          };
        }
        // A projection-only plan (events: []) is allowed for transient operational states such as
        // the pipeline progress; anything that changes data, notifies or enqueues needs an event.
        if (
          plan.events.length === 0 &&
          (plan.version || (plan.webhooks?.length ?? 0) > 0 || (plan.jobs?.length ?? 0) > 0)
        ) {
          throw new Error('a mutation must append at least one event');
        }

        // SPEC 24.4, 24.11 and 24.15: approval is an authorised decision. An office user or an
        // authenticated API client (a key issued by the back office, D-13) may approve. The system
        // may approve only through the automatic approval rule, which this re-checks against the
        // plan itself (auto-approve-guard.ts); field users never can. Nothing has been written yet
        // when this throws.
        if (actorInput.kind !== 'office_user' && actorInput.kind !== 'api_client') {
          const approves =
            (plan.projection?.reviewStatus === 'APPROVED' && record.reviewStatus !== 'APPROVED') ||
            plan.events.some((e) => e.type === 'approved') ||
            (plan.webhooks ?? []).some((w) => w.event === 'cmr.approved');
          if (approves) {
            const why = autoApprovalViolation(plan, actorInput, record, env.AUTO_APPROVE_MIN_MATCH);
            if (why) {
              throw new Error(
                `only an office user or an authenticated API client may approve a record, except through the automatic approval rule (SPEC 24.4, 24.11, 24.15): ${why}`,
              );
            }
          }
        }

        const actor = await resolveActorRef(tx, actorInput);
        // Events flagged asSystem are hashed under the system actor (T-01-44).
        const systemActor = plan.events.some((e) => e.asSystem)
          ? await resolveActorRef(tx, SYSTEM_ACTOR)
          : null;
        const patch: Prisma.CmrRecordUncheckedUpdateInput = projectionData(plan.projection);

        let versionInfo: { versionNo: number; dataHash: string } | null = null;
        if (plan.version) {
          const versionNo = record.currentVersion + 1;
          const canonical = canonicalJson(plan.version.data);
          const hash = dataHash(plan.version.data);
          await tx.cmrVersion.create({
            data: {
              cmrId,
              versionNo,
              data: toPlainJson(plan.version.data) as Prisma.InputJsonValue,
              canonical,
              dataHash: hash,
              reason: plan.version.reason,
              actorRef: actor.ref,
              actorKind: actor.kind,
              at: new Date(nowIso()),
            },
          });
          versionInfo = { versionNo, dataHash: hash };
          patch.currentVersion = versionNo;
        }

        // The first event carries the version fingerprint and the idempotency key.
        const events = plan.events.map((e, i) => {
          let payload: unknown = e.payload;
          if (i === 0 && versionInfo) {
            const isObject = typeof payload === 'object' && payload !== null && !Array.isArray(payload);
            payload = isObject
              ? { ...(payload as object), version: versionInfo }
              : { value: payload, version: versionInfo };
          }
          return {
            type: e.type,
            payload,
            eventKey: i === 0 ? opts.eventKey : undefined,
            actor: e.asSystem && systemActor ? systemActor : undefined,
          };
        });
        // podStatus depends on the order link, the review decision, the flags and the stage (D-14).
        // Order rows are locked first, in id order, before the CmrRecord update takes its FK lock.
        const proj = plan.projection;
        const touchesPod =
          proj !== undefined &&
          (proj.orderId !== undefined ||
            proj.reviewStatus !== undefined ||
            proj.flagCodes !== undefined ||
            proj.stage !== undefined);
        const orderIds = touchesPod
          ? [...new Set([record.orderId, proj.orderId].filter((v): v is string => typeof v === 'string'))]
          : [];
        if (orderIds.length > 0) await lockOrdersTx(tx, orderIds);

        // Head and projection move in one update.
        const head = await appendEventsTx(tx, record, actor, events, patch);
        if (orderIds.length > 0) await recomputePodStatusTx(tx, orderIds);

        // The post-state record, so the payload base shows the new state and the recomputed podStatus.
        const post = {
          ...record,
          ...(proj?.reviewStatus !== undefined ? { reviewStatus: proj.reviewStatus } : {}),
          ...(proj?.stage !== undefined ? { stage: proj.stage } : {}),
          ...(proj?.orderId !== undefined ? { orderId: proj.orderId } : {}),
          ...(proj?.flagCodes !== undefined ? { flagCodes: proj.flagCodes } : {}),
          ...(proj?.pipelineState !== undefined ? { pipelineState: proj.pipelineState } : {}),
          headSeq: head.headSeq,
          headHash: head.headHash,
        };
        const hasWebhooks = (plan.webhooks?.length ?? 0) > 0;
        const postOrder =
          hasWebhooks && post.orderId
            ? await tx.order.findUnique({ where: { id: post.orderId }, select: { dsvOrderId: true, podStatus: true } })
            : null;
        // Webhook outbox rows: one per active subscription listening to the event.
        if (hasWebhooks) {
          deliveryIds.push(...(await writeOutboxTx(tx, plan.webhooks ?? [], { record: post, order: postOrder })));
        }

        // Jobs commit or roll back together with everything above. pg-boss is resolved only when the
        // plan really enqueues something: approve, reject and edit enqueue nothing, so they keep
        // working while pg-boss cannot start (WR-06). Webhooks use the outbox table, not pg-boss.
        if (plan.jobs && plan.jobs.length > 0) {
          const boss = await getBoss();
          for (const j of plan.jobs) {
            await boss.send(j.queue, j.data, { ...j.options, db: fromPrisma(tx) });
          }
        }

        return {
          replayed: false,
          headSeq: head.headSeq,
          headHash: head.headHash,
          versionNo: versionInfo?.versionNo ?? record.currentVersion,
          deliveryIds,
        };
      }, TX_OPTIONS);
      // After commit, best effort and never awaited: a slow or missing pg-boss must not delay or
      // fail a mutation that is already stored. The outbox row stays the source of truth.
      if (result.deliveryIds.length > 0) {
        const notify = opts.notify ?? notifyDeliveries;
        void Promise.resolve()
          .then(() => notify(result.deliveryIds))
          .catch(() => undefined);
      }
      return result;
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err) || attempt === MAX_ATTEMPTS - 1) throw err;
    }
  }
  throw lastErr;
}
