import { dataHash } from '@/lib/audit/canonical';
import { decideInTx, type DecideOutput } from '@/lib/cmr/decide';
import type { MutateCtx } from '@/lib/cmr/kernel-types';
import type { CmrFields } from '@/lib/cmr/schema';
import { SYSTEM_ACTOR } from '@/lib/cmr/actors';
import { mutate } from '@/lib/cmr/service';
import { toCmrFields, type Wire } from '@/lib/cmr/wire';
import { prisma } from '@/lib/db';
import { ExtractionTransportError, type ExtractionClient, type ExtractionResponse } from '@/lib/extraction/client';
import { getExtractionClient, scenarioFor } from '@/lib/extraction';
import { parseCompletion, type ParseResult } from '@/lib/extraction/parse';
import { PARTIAL_CONFIDENCE_CAP, capConfidences } from '@/lib/extraction/salvage';
import { log } from '@/lib/log';
import { storage } from '@/lib/storage';
import { FLAG_SEVERITY, type Flag } from '@/lib/validation/types';
import type { PipelineState } from '@/generated/prisma/enums';

/** A first model call slower than this is not retried in-process: a second one would likely time out too and costs a request (D-03). */
export const SLOW_FIRST_CALL_MS = 30_000;

export type RunExtractionOptions = {
  signal?: AbortSignal;
  client?: ExtractionClient;
  now?: Date;
  /** Observes every pipelineState written (tests, progress logging). */
  onState?: (state: PipelineState) => void;
};

export type RunExtractionResult = {
  outcome: 'done' | 'failed' | 'skipped' | 'replayed';
  parseStatus?: ParseResult['status'];
};

/** Step 5a: the wire answer becomes SPEC §8 data; a salvaged answer gets every confidence capped (D-04). */
export function buildExtractedVersion(wire: Wire, parseStatus: 'ok' | 'partial'): CmrFields {
  const data = toCmrFields(wire);
  return parseStatus === 'partial' ? capConfidences(data, PARTIAL_CONFIDENCE_CAP) : data;
}

/**
 * Step 5b: what happens to the record after extraction. Runs INSIDE the mutate callback (same
 * transaction, same eventKey): validators, order match, comparison, duplicate check, flags
 * and the review projection: NEEDS_REVIEW, or APPROVED by the system when the automatic approval
 * rule holds (SPEC 24.15). The model call has already
 * happened; nothing here does I/O beyond reads through the transaction. The returned data is the calibrated version to write.
 */
export function decideAfterExtraction(
  ctx: MutateCtx,
  data: CmrFields,
  parseStatus: 'ok' | 'partial',
): Promise<DecideOutput> {
  return decideInTx(ctx, { data, parseStatus, reason: 'extracted' });
}

async function setState(cmrId: string, state: PipelineState, onState?: (s: PipelineState) => void) {
  // Projection-only write (no event). It must never overwrite a finished record: a concurrent or
  // late run sees reviewStatus != PROCESSING under the row lock and does nothing.
  await mutate(
    cmrId,
    SYSTEM_ACTOR,
    (ctx) => (ctx.record.reviewStatus === 'PROCESSING' ? { events: [], projection: { pipelineState: state } } : null),
  );
  onState?.(state);
}

async function loadPages(cmrId: string, fileNames: unknown) {
  const files = await prisma.fileRef.findMany({
    where: { cmrId, kind: 'ORIGINAL_PAGE' },
    orderBy: { page: 'asc' },
    select: { blobId: true, mime: true, page: true },
  });
  const names = Array.isArray(fileNames) ? (fileNames as unknown[]) : [];
  return Promise.all(
    files.map(async (f, i) => ({
      bytes: await storage.get(f.blobId),
      mime: f.mime,
      fileName: typeof names[i] === 'string' ? (names[i] as string) : undefined,
    })),
  );
}

/** Marks a record as unreadable: EXTRACTION_FAILED (block) in review. Idempotent via the shared eventKey. */
export async function failExtraction(cmrId: string, reason: string, onState?: (s: PipelineState) => void) {
  const flag: Flag = {
    code: 'EXTRACTION_FAILED',
    severity: FLAG_SEVERITY.EXTRACTION_FAILED,
    message: 'The document could not be read automatically.',
  };
  const res = await mutate(
    cmrId,
    SYSTEM_ACTOR,
    (ctx) =>
      ctx.record.reviewStatus === 'PROCESSING'
        ? {
            events: [{ type: 'flag_added', payload: { code: flag.code, severity: flag.severity, reason } }],
            projection: {
              flags: [flag],
              flagCodes: [flag.code],
              pipelineState: 'FAILED',
              reviewStatus: 'NEEDS_REVIEW',
            },
            webhooks: [
              {
                event: 'cmr.needs_review',
                data: {
                  cmrId: ctx.record.id,
                  publicId: ctx.record.publicId,
                  reviewStatus: 'NEEDS_REVIEW',
                  stage: ctx.record.stage,
                  orderId: null,
                  flags: [flag],
                },
              },
            ],
          }
        : null,
    { eventKey: 'extracted:' + cmrId },
  );
  if (!res.replayed && !res.noop) onState?.('FAILED');
  log.warn({ cmrId, reason }, 'extraction failed');
  return res;
}

/**
 * Reads the pages with the extraction client and writes version 1 through the kernel.
 * The model call happens OUTSIDE any transaction (T-01-36); only the decision function runs inside
 * mutate(). Replaying (job retry, sweeper, double delivery) is a no-op by eventKey (T-01-39).
 */
export async function runExtraction(cmrId: string, opts: RunExtractionOptions = {}): Promise<RunExtractionResult> {
  const client = opts.client ?? getExtractionClient();
  const now = opts.now ?? new Date();
  const startedAt = Date.now();

  const record = await prisma.cmrRecord.findUnique({
    where: { id: cmrId },
    select: { id: true, reviewStatus: true, meta: true, capturedAt: true },
  });
  if (!record || record.reviewStatus !== 'PROCESSING') return { outcome: 'skipped' };

  await setState(cmrId, 'READING', opts.onState);
  const pages = await loadPages(cmrId, (record.meta as { fileNames?: unknown } | null)?.fileNames);
  const scenario = scenarioFor(record);

  // Model call(s): no transaction is open here. One retry on unusable output (FR-B-10), only when
  // the first call was fast. A transport error (429, 400, timeout, ...) propagates at once: the
  // queue spaces its retry, and every call counts against the free 50 per day (D-03, T-03-20).
  let attempts = 0;
  let response: ExtractionResponse;
  let parsed: ParseResult;
  do {
    attempts += 1;
    try {
      response = await client.extract({ cmrId, pages, scenario, now, signal: opts.signal });
    } catch (err) {
      log.info(
        { cmrId, n: attempts, status: err instanceof ExtractionTransportError ? err.kind : 'error' },
        'extraction.call',
      );
      throw err;
    }
    parsed = parseCompletion(response.raw);
    log.info({ cmrId, n: attempts, status: parsed.status, latencyMs: response.latencyMs }, 'extraction.call');
  } while (parsed.status === 'retry' && attempts < 2 && response.latencyMs <= SLOW_FIRST_CALL_MS);

  if (parsed.status === 'retry' || !parsed.wire) {
    await failExtraction(cmrId, parsed.reason ?? 'unusable model output', opts.onState);
    return { outcome: 'failed', parseStatus: 'retry' };
  }

  await setState(cmrId, 'CHECKING', opts.onState);

  const wire = parsed.wire;
  const parseStatus = parsed.status;
  // Hash of the canonical JSON (RFC 8785): it survives the jsonb round trip of the stored raw body.
  const rawSha256 = dataHash(response.raw);
  const res = await mutate(
    cmrId,
    SYSTEM_ACTOR,
    async (ctx) => {
      if (ctx.record.reviewStatus !== 'PROCESSING') return null;
      const decision = await decideAfterExtraction(ctx, buildExtractedVersion(wire, parseStatus), parseStatus);
      return {
        version: { data: decision.data, reason: 'extracted' },
        events: [
          {
            type: 'extracted',
            payload: {
              model: response.model,
              provider: response.provider,
              usage: response.usage,
              latencyMs: response.latencyMs,
              parseStatus,
              droppedKeys: parsed.droppedKeys,
              repairs: parsed.repairs,
              rawSha256,
              ...(response.replay ? { replay: true } : {}),
            },
          },
          ...decision.events,
        ],
        projection: {
          extraction: {
            raw: response.raw,
            model: response.model,
            provider: response.provider,
            usage: response.usage,
            latencyMs: response.latencyMs,
            attempts,
            ...(response.replay ? { replay: true } : {}),
            parse: { status: parseStatus, droppedKeys: parsed.droppedKeys, repairs: parsed.repairs },
          },
          pipelineState: 'DONE',
          ...decision.projection,
        },
        // cmr.extracted for the first reading, then the decision's own events (needs_review).
        // failExtraction stays needs_review only (D-22).
        webhooks: [{ event: 'cmr.extracted', data: { parseStatus, flags: decision.flags } }, ...decision.webhooks],
        ...(decision.autoApproval ? { autoApproval: decision.autoApproval } : {}),
      };
    },
    { eventKey: 'extracted:' + cmrId },
  );

  if (res.replayed || res.noop) return { outcome: 'replayed', parseStatus };
  opts.onState?.('DONE');
  // NFR-01 / NFR-08: model latency, time inside the pipeline, and capture to extracted.
  const finishedAt = opts.now ?? new Date();
  log.info(
    {
      cmrId,
      latencyMs: response.latencyMs,
      totalMs: Date.now() - startedAt,
      captureToExtractedMs: finishedAt.getTime() - record.capturedAt.getTime(),
      model: response.model,
    },
    'extraction done',
  );
  return { outcome: 'done', parseStatus };
}
