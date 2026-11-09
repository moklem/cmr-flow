import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { approveRecord, rejectRecord } from '@/lib/cmr/review';
import { createCmr, mutate } from '@/lib/cmr/service';
import { getBoss } from '@/lib/jobs/boss';
import { QUEUES } from '@/lib/jobs/queues';
import { captureInput, TEST_URL } from './helpers';

// WR-06: only a plan that really enqueues a job needs pg-boss. Office decisions and edits touch the
// database only, so they must keep working while pg-boss cannot start.

process.env.DATABASE_URL = TEST_URL;

const db = createPrismaClient(TEST_URL, 8);
const SYSTEM = { kind: 'system', label: 'system' } as const;
const CLERK = { username: 'clerk_no_boss' };

async function reviewable() {
  const { record } = await createCmr(captureInput(), { db });
  await mutate(
    record.id,
    SYSTEM,
    () => ({ events: [], projection: { reviewStatus: 'NEEDS_REVIEW', flagCodes: [] } }),
    { db },
  );
  return record;
}

/** Make getBoss() fail the way a failed boss.start() does, and put the real one back afterwards. */
async function withBossDown<T>(fn: () => Promise<T>): Promise<T> {
  const real = globalThis.__bossPromise;
  const down = Promise.reject(new Error('pg-boss cannot start (test)'));
  down.catch(() => undefined);
  globalThis.__bossPromise = down;
  try {
    return await fn();
  } finally {
    globalThis.__bossPromise = real;
  }
}

beforeAll(async () => {
  await getBoss();
});

afterAll(async () => {
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('mutate() resolves pg-boss lazily (WR-06)', () => {
  it('approves and rejects while pg-boss is unavailable', async () => {
    const a = await reviewable();
    const b = await reviewable();
    await withBossDown(async () => {
      const approved = await approveRecord(a.id, CLERK, 'ok', db);
      expect(approved).toMatchObject({ reviewStatus: 'APPROVED', decidedBy: 'office', changed: true });
      const rejected = await rejectRecord(b.id, CLERK, 'photo unreadable', db);
      expect(rejected).toMatchObject({ reviewStatus: 'REJECTED', changed: true });
    });
    expect((await db.auditEvent.findMany({ where: { cmrId: a.id }, orderBy: { seq: 'asc' } })).map((e) => e.type)).toEqual([
      'captured',
      'approved',
    ]);
  });

  it('a mutation with a version and a webhook but no job also works without pg-boss', async () => {
    const rec = await reviewable();
    await withBossDown(() =>
      mutate(
        rec.id,
        SYSTEM,
        () => ({
          version: { data: { probe: true }, reason: 'office_edit' },
          events: [{ type: 'flag_added', payload: { reason: 'no job' } }],
          webhooks: [{ event: 'cmr.needs_review', data: { cmrId: rec.id } }],
        }),
        { db },
      ),
    );
    expect((await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } })).currentVersion).toBe(1);
  });

  it('a plan that enqueues a job still needs pg-boss and then rolls back completely', async () => {
    const rec = await reviewable();
    const before = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
    await expect(
      withBossDown(() =>
        mutate(
          rec.id,
          SYSTEM,
          () => ({
            events: [{ type: 'flag_added', payload: { reason: 'needs a job' } }],
            jobs: [{ queue: QUEUES.route, data: { cmrId: rec.id } }],
          }),
          { db },
        ),
      ),
    ).rejects.toThrow(/pg-boss cannot start/);
    const after = await db.cmrRecord.findUniqueOrThrow({ where: { id: rec.id } });
    expect(after.headSeq).toBe(before.headSeq);
    expect(await db.auditEvent.count({ where: { cmrId: rec.id } })).toBe(before.headSeq);
  });

  it('createCmr for a new capture needs pg-boss and stores nothing without it; a replay does not need it', async () => {
    const input = captureInput();
    await expect(withBossDown(() => createCmr(input, { db }))).rejects.toThrow(/pg-boss cannot start/);
    expect(await db.cmrRecord.findUnique({ where: { captureKey: input.captureKey } })).toBeNull();

    const first = await createCmr(input, { db });
    expect(first.created).toBe(true);
    const replay = await withBossDown(() => createCmr(input, { db }));
    expect(replay).toMatchObject({ created: false, record: { id: first.record.id } });
  });
});
