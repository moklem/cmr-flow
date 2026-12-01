/**
 * Pre-processed demo records (D-16, D-17): after a reset the inbox is never empty. Each entry of
 * fixtures/demo-records.json becomes a real CmrRecord created through the kernel (`createCmr`), whose
 * extraction runs through the replay client on the model's recorded raw output and then through the
 * normal parser, validators and order matching. Nothing is invented: a stem without a recording (or
 * without its fixture image) is skipped and reported as missing, and a recording the parser cannot use
 * never becomes a record. The normal decision step applies (SPEC 24.15): a record that matches its order with at least the
 * automatic approval threshold is approved by the system, the others land in NEEDS_REVIEW.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { sha256Hex } from '@/lib/audit/canonical';
import { createCmr } from '@/lib/cmr/service';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import type { ExtractionClient } from '@/lib/extraction/client';
import { parseCompletion } from '@/lib/extraction/parse';
import { runExtraction } from '@/lib/extraction/pipeline';
import { RECORDINGS_ROOT, loadRecordingRaw, readIndex } from '@/lib/extraction/recordings';
import { ReplayExtractionClient } from '@/lib/extraction/replay';
import { log, summarizeError } from '@/lib/log';
import { scheduleRouteCheck } from '@/lib/route/record';
import type { SeedRecordsResult } from '@/lib/demo/reset';
import type { PrismaClient } from '@/generated/prisma/client';

/**
 * Recording set the demo records are replayed from when EXTRACTION_REPLAY_SET is not set. It is a
 * configuration default, not logic: plan 03-11 may lock another model, which then only needs the env
 * variable (or a change of this one line). Provisional winner of the day-1 comparison (2026-11-18).
 */
export const DEFAULT_DEMO_REPLAY_SET = 'nvidia__nemotron-3.5-super-vl__free';

export const DEMO_ACTOR_LABEL = 'Demo driver';

const listSchema = z.array(z.object({ stem: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/), label: z.string().min(1) }));
export type DemoRecordEntry = z.infer<typeof listSchema>[number];

export async function loadDemoRecordList(file = path.join(process.cwd(), 'fixtures', 'demo-records.json')): Promise<DemoRecordEntry[]> {
  return listSchema.parse(JSON.parse(await readFile(file, 'utf8')));
}

export type SeedRecordsDeps = {
  /** Token of the Demo dock capture link the records come through. */
  captureLinkToken: string;
  db?: PrismaClient;
  /** Recording set directory name. Default: EXTRACTION_REPLAY_SET, else DEFAULT_DEMO_REPLAY_SET. */
  set?: string;
  /** Recordings root (tests pass tests/fixtures/recordings). */
  recordingsRoot?: string;
  /** Directory of the fixture images `<stem>.jpg` (tests may pass their own). */
  imagesDir?: string;
  /** Extraction client for one stem. Default: the replay client forced to that stem. */
  clientFor?: (stem: string, set: string, root: string) => ExtractionClient;
  /** Remove the extract job createCmr queued, so a running worker does not extract the record a second time. */
  dropExtractJob?: (cmrId: string) => Promise<void>;
  /** Enqueue the route check after a done extraction (same as the extract handler). */
  scheduleRoute?: (cmrId: string, orderId: string) => Promise<void>;
};

async function defaultDropExtractJob(cmrId: string): Promise<void> {
  try {
    const { getBoss } = await import('@/lib/jobs/boss');
    const { QUEUES } = await import('@/lib/jobs/queues');
    const boss = await getBoss();
    const jobs = await boss.findJobs(QUEUES.extract, { key: cmrId });
    if (jobs.length > 0) await boss.deleteJob(QUEUES.extract, jobs.map((j) => j.id));
  } catch (err) {
    log.warn({ cmrId, err: summarizeError(err) }, 'demo seed: could not remove the queued extract job');
  }
}

/** A recording is usable only when it exists and the normal parser accepts it (never a failed record in the inbox). */
async function recordingUsable(set: string, root: string, stem: string): Promise<boolean> {
  try {
    const index = await readIndex(set, root);
    if (!index || !Object.hasOwn(index.entries, stem)) return false;
    const raw = await loadRecordingRaw(set, index.entries[stem]!, root);
    const parsed = parseCompletion(raw);
    return parsed.status !== 'retry' && parsed.wire !== undefined;
  } catch {
    return false;
  }
}

export async function seedDemoRecords(list: DemoRecordEntry[], deps: SeedRecordsDeps): Promise<SeedRecordsResult> {
  const db = deps.db ?? prisma;
  const set = deps.set ?? env.EXTRACTION_REPLAY_SET ?? DEFAULT_DEMO_REPLAY_SET;
  const root = deps.recordingsRoot ?? RECORDINGS_ROOT;
  const imagesDir = deps.imagesDir ?? path.join(process.cwd(), 'fixtures', 'cmr-images');
  const clientFor =
    deps.clientFor ?? ((stem, s, r) => new ReplayExtractionClient({ root: r, set: s, forcedScenario: stem, latencyMs: 0 }));
  const dropJob = deps.dropExtractJob ?? defaultDropExtractJob;
  const schedule = deps.scheduleRoute ?? ((cmrId, orderId) => scheduleRouteCheck(cmrId, 'extracted', orderId));

  const result: SeedRecordsResult = { seeded: [], missing: [] };
  for (const entry of list) {
    const { stem } = entry;
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await readFile(path.join(imagesDir, `${stem}.jpg`)));
    } catch {
      log.warn({ stem }, 'demo seed: fixture image not found, skipped');
      result.missing.push(stem);
      continue;
    }
    if (!(await recordingUsable(set, root, stem))) {
      log.warn({ stem, set }, 'demo seed: no usable recording, skipped');
      result.missing.push(stem);
      continue;
    }

    try {
      const { record } = await createCmr(
        {
          captureKey: randomUUID(),
          captureLinkToken: deps.captureLinkToken,
          moment: 'DELIVERY_POD',
          actor: { kind: 'field_user', label: DEMO_ACTOR_LABEL, deviceId: 'demo-seed', locale: 'en' },
          pages: [{ bytes, mime: 'image/jpeg', sha256: sha256Hex(bytes), fileName: `${stem}.jpg` }],
          meta: {
            qualityOverrides: [],
            attestation: { qualityOk: true, signed: true, moment: 'DELIVERY_POD', at: new Date().toISOString() },
          },
        },
        { db },
      );
      await dropJob(record.id);
      const out = await runExtraction(record.id, { client: clientFor(stem, set, root) });
      if (out.outcome !== 'done') {
        log.warn({ stem, outcome: out.outcome }, 'demo seed: extraction did not finish');
        result.missing.push(stem);
        continue;
      }
      const row = await db.cmrRecord.findUnique({ where: { id: record.id }, select: { orderId: true } });
      if (row?.orderId) await schedule(record.id, row.orderId).catch(() => undefined);
      result.seeded.push(stem);
    } catch (err) {
      log.warn({ stem, err: summarizeError(err) }, 'demo seed: record failed, skipped');
      result.missing.push(stem);
    }
  }
  return result;
}
