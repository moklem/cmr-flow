import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCmr } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { failExtraction } from '@/lib/extraction/pipeline';
import { sweepHandler, sweepStuck } from '@/lib/jobs/handlers/sweep';
import { captureInput } from './helpers';

const url = process.env.TEST_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_test';
process.env.DATABASE_URL = url;
const db = createPrismaClient(url, 5);

beforeAll(async () => {
  await getBoss();
});

afterAll(async () => {
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('sweepStuck (FND-04, D-06)', () => {
  it('re-enqueues a record PROCESSING for 3 minutes and leaves a 30 second old one alone', async () => {
    const { record } = await createCmr(captureInput(), { db });
    const sent: string[] = [];
    const send = async (id: string) => {
      sent.push(id);
    };

    const soon = await sweepStuck({ now: new Date(Date.now() + 30_000), send });
    expect(soon).not.toContain(record.id);
    expect(sent).not.toContain(record.id);

    const later = await sweepStuck({ now: new Date(Date.now() + 3 * 60_000), send });
    expect(later).toContain(record.id);
    expect(sent).toContain(record.id);
  });

  it('ignores records that are no longer PROCESSING', async () => {
    const { record } = await createCmr(captureInput(), { db });
    // Finish the record through the kernel the way the pipeline does.
    const { mutate } = await import('@/lib/cmr/service');
    await mutate(record.id, { kind: 'system', label: 'system' }, () => ({
      events: [{ type: 'flag_added', payload: { code: 'EXTRACTION_FAILED' } }],
      projection: { reviewStatus: 'NEEDS_REVIEW', pipelineState: 'FAILED' },
    }));
    const swept = await sweepStuck({ now: new Date(Date.now() + 10 * 60_000), send: async () => {} });
    expect(swept).not.toContain(record.id);
  });

  it('the default sender enqueues a real extract job for a stuck record', async () => {
    const { record } = await createCmr(captureInput(), { db });
    const swept = await sweepStuck({ now: new Date(Date.now() + 3 * 60_000) });
    expect(swept).toContain(record.id);
    const boss = await getBoss();
    // Both the upload job and the sweeper job exist for the record; duplicates are harmless.
    const jobs = await boss.findJobs('extract', { data: { cmrId: record.id } });
    expect(jobs.length).toBeGreaterThanOrEqual(1);
  });

  describe('attempt cap (WR-03)', () => {
    const MIN = 60_000;

    /** Only the record under test is failed for real; stale records of earlier test files are left alone. */
    const failOnly = (id: string, failed: string[]) => async (cmrId: string, reason: string) => {
      failed.push(cmrId);
      if (cmrId === id) await failExtraction(cmrId, reason);
    };

    it('re-enqueues a record that never completes at most maxSweeps times, then fails it through the kernel', async () => {
      const { record } = await createCmr(captureInput(), { db });
      const base = Date.now();
      const sent: string[] = [];
      const failed: string[] = [];
      const run = (minutes: number) =>
        sweepStuck({
          now: new Date(base + minutes * MIN),
          maxSweeps: 3,
          send: async (id) => {
            sent.push(id);
          },
          fail: failOnly(record.id, failed),
        });

      expect(await run(3)).toContain(record.id);
      expect(await run(6)).toContain(record.id);
      expect(await run(9)).toContain(record.id);
      expect(sent.filter((id) => id === record.id)).toHaveLength(3);
      expect(failed).not.toContain(record.id);

      // The fourth sweep does not enqueue again: it marks the record as failed.
      expect(await run(12)).not.toContain(record.id);
      expect(sent.filter((id) => id === record.id)).toHaveLength(3);
      expect(failed).toContain(record.id);

      const after = await db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } });
      expect(after.reviewStatus).toBe('NEEDS_REVIEW');
      expect(after.pipelineState).toBe('FAILED');
      expect(after.flagCodes).toContain('EXTRACTION_FAILED');
      expect((after.meta as { sweeps?: number }).sweeps).toBe(3);
      const flagEvent = await db.auditEvent.findFirstOrThrow({ where: { cmrId: record.id, type: 'flag_added' } });
      expect(flagEvent.payload).toMatchObject({ code: 'EXTRACTION_FAILED' });
      expect((flagEvent.payload as { reason: string }).reason).toMatch(/after 3 sweeper re-enqueues/);

      // Later sweeps never touch it again.
      const failedBefore = failed.filter((id) => id === record.id).length;
      expect(await run(30)).not.toContain(record.id);
      expect(failed.filter((id) => id === record.id)).toHaveLength(failedBefore);
    });

    it('does not count a record again while its last sweep is younger than the stuck window', async () => {
      const { record } = await createCmr(captureInput(), { db });
      const base = Date.now();
      const sent: string[] = [];
      const run = (minutes: number) =>
        sweepStuck({
          now: new Date(base + minutes * MIN),
          maxSweeps: 3,
          send: async (id) => {
            sent.push(id);
          },
          fail: async () => {},
        });
      expect(await run(3)).toContain(record.id);
      // One minute later (the sweeper runs every minute): the re-enqueued job may still be running.
      expect(await run(4)).not.toContain(record.id);
      expect(await run(4.5)).not.toContain(record.id);
      expect(await run(5.5)).toContain(record.id);
      expect(sent.filter((id) => id === record.id)).toHaveLength(2);
    });

    it('maxSweeps 0 fails a stuck record without ever re-enqueueing it', async () => {
      const { record } = await createCmr(captureInput(), { db });
      const sent: string[] = [];
      const failed: string[] = [];
      const swept = await sweepStuck({
        now: new Date(Date.now() + 3 * MIN),
        maxSweeps: 0,
        send: async (id) => {
          sent.push(id);
        },
        fail: failOnly(record.id, failed),
      });
      expect(swept).not.toContain(record.id);
      expect(sent).not.toContain(record.id);
      expect(failed).toContain(record.id);
      const after = await db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } });
      expect(after.pipelineState).toBe('FAILED');
    });
  });
});

describe('sweepHandler (webhook sweep wired in, 02-07)', () => {
  it('still resolves when there are no overdue webhook deliveries', async () => {
    const overdue = await db.webhookDelivery.count({
      where: { deliveredAt: null, failedAt: null, nextAttemptAt: { lt: new Date(Date.now() - 120_000) } },
    });
    expect(overdue).toBe(0);
    await expect(sweepHandler()).resolves.toBeUndefined();
  });
});
