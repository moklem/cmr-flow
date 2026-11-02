import 'dotenv/config';
import { PgBoss, fromPrisma } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { ensureQueues, QUEUES } from '@/lib/jobs/queues';

// Spike S1: does pg-boss's fromPrisma(tx) enqueue atomically inside a Prisma 7.10.1 transaction?
const url = process.env.TEST_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_test';

describe('pg-boss transactional enqueue via fromPrisma(tx)', () => {
  const prisma = createPrismaClient(url, 5);
  const boss = new PgBoss({ connectionString: url, max: 3, schedule: false });

  beforeAll(async () => {
    boss.on('error', () => undefined);
    await boss.start();
    await ensureQueues(boss);
  });

  afterAll(async () => {
    await boss.stop({ graceful: false });
    await prisma.$disconnect();
  });

  it('job exists after the transaction commits', async () => {
    const id = await prisma.$transaction(async (tx) =>
      boss.send(QUEUES.extract, { probe: 'commit' }, { db: fromPrisma(tx) }),
    );
    expect(id).toBeTruthy();
    const job = await boss.getJobById(QUEUES.extract, id as string);
    expect(job).not.toBeNull();
    expect(job?.data).toEqual({ probe: 'commit' });
  });

  it('job does not exist after the transaction rolls back', async () => {
    let id: string | null = null;
    await expect(
      prisma.$transaction(async (tx) => {
        id = await boss.send(QUEUES.extract, { probe: 'rollback' }, { db: fromPrisma(tx) });
        throw new Error('force rollback');
      }),
    ).rejects.toThrow('force rollback');
    expect(id).toBeTruthy();
    const job = await boss.getJobById(QUEUES.extract, id as unknown as string);
    expect(job).toBeNull();
  });
});
