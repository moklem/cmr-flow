/**
 * Mutation kernel. This is the ONLY module allowed to create AuditEvent, CmrVersion, FileRef or
 * Blob rows, or to update CmrRecord (Pattern 1). Route handlers and workers call into here.
 */
import { fromPrisma } from 'pg-boss';
import { sha256Hex, toPlainJson } from '@/lib/audit/canonical';
import { GENESIS, hashEvent } from '@/lib/audit/hash';
import type { ChainActor, JsonValue } from '@/lib/audit/types';
import { resolveActorRef, type ActorInput } from '@/lib/cmr/actors';
import { newPublicId, newToken, nowIso } from '@/lib/cmr/ids';
import { prisma } from '@/lib/db';
import type { CaptureMoment } from '@/generated/prisma/enums';
import type { PrismaClient } from '@/generated/prisma/client';
import { getBoss } from '@/lib/jobs/boss';
import { QUEUES } from '@/lib/jobs/queues';
import { storage, type TxClient } from '@/lib/storage';

const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;
const VIEW_LINK_DAYS = 365;
const MAX_ATTEMPTS = 3;

export type CreateCaptureInput = {
  captureKey: string;
  captureLinkToken: string;
  moment: CaptureMoment;
  actor: ActorInput;
  pages: { bytes: Uint8Array; mime: string; sha256: string; fileName?: string }[];
  meta: {
    qualityOverrides: { page: number; reason: string; metric?: number }[];
    mockScenario?: string;
    orderHint?: string;
  };
};

export type CreateCmrResult = {
  created: boolean;
  record: { id: string; publicId: string; statusToken: string; viewToken: string };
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
  events: { type: string; payload: unknown; eventKey?: string }[],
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
      actor: { ref: actor.ref, kind: actor.kind },
      payload,
      at,
      prevHash,
    });
    await tx.auditEvent.create({
      data: {
        cmrId: rec.id,
        seq,
        type: e.type,
        actor: { ref: actor.ref, kind: actor.kind },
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
  await tx.cmrRecord.update({ where: { id: rec.id }, data: { headSeq: seq, headHash: prevHash } });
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
  return { created: false, record: { ...rec, viewToken: link?.token ?? '' } };
}

async function uniquePublicId(tx: TxClient): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const id = newPublicId();
    if (!(await tx.cmrRecord.findUnique({ where: { publicId: id }, select: { id: true } }))) return id;
  }
  throw new Error('could not allocate a unique publicId');
}

/**
 * Create a PAPER CmrRecord from a capture: record, exact-bytes files, genesis event, VIEW share
 * link and the extract job, in one transaction. Idempotent by captureKey. No network calls inside.
 */
export async function createCmr(
  input: CreateCaptureInput,
  opts: { db?: PrismaClient } = {},
): Promise<CreateCmrResult> {
  const db = opts.db ?? prisma;
  const boss = await getBoss(); // resolved before the tx so no connection is held while booting

  let lastErr: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        const existing = await existingResult(tx, input.captureKey);
        if (existing) return existing;

        const publicId = await uniquePublicId(tx);
        const statusToken = newToken();
        const viewToken = newToken();
        const capturedAt = new Date(nowIso());

        // The unique captureKey insert comes first: a concurrent duplicate fails here, before any
        // blob is written.
        const rec = await tx.cmrRecord.create({
          data: {
            publicId,
            statusToken,
            captureKey: input.captureKey,
            captureLinkToken: input.captureLinkToken,
            origin: 'PAPER',
            captureMoment: input.moment,
            stage: 'CAPTURED',
            reviewStatus: 'PROCESSING',
            pipelineState: 'RECEIVED',
            capturedAt,
            headSeq: 0,
            headHash: GENESIS,
            meta: toPlainJson({
              fileNames: input.pages.map((p) => p.fileName ?? null),
              qualityOverrides: input.meta.qualityOverrides,
              mockScenario: input.meta.mockScenario,
              orderHint: input.meta.orderHint,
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
        await appendEventsTx(tx, rec, actor, [
          {
            type: 'captured',
            payload: {
              moment: input.moment,
              pages: pagePayload,
              qualityOverrides: input.meta.qualityOverrides,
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

        await boss.send(QUEUES.extract, { cmrId: rec.id }, { db: fromPrisma(tx), singletonKey: rec.id });

        return { created: true, record: { id: rec.id, publicId, statusToken, viewToken } };
      }, TX_OPTIONS);
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err) || attempt === MAX_ATTEMPTS - 1) throw err;
    }
  }
  throw lastErr;
}
