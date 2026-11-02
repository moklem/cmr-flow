import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCmr } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { sweepStuck } from '@/lib/jobs/handlers/sweep';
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
});
