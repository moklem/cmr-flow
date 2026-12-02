import { describe, expect, it, vi } from 'vitest';

// DEMO_SEED_RECORDS (SPEC 24.16): the pitch instance resets to an EMPTY inbox. env is parsed once at
// import, so each test loads the deps fresh after setting the variable.

async function seedRecordsFor(value: string | undefined) {
  vi.resetModules();
  process.env.DATABASE_URL ??= 'postgresql://cmr:cmr@localhost:5433/cmr';
  if (value === undefined) delete process.env.DEMO_SEED_RECORDS;
  else process.env.DEMO_SEED_RECORDS = value;
  const { defaultDemoResetDeps } = await import('@/lib/demo/route');
  return defaultDemoResetDeps().seedRecords!;
}

const seed = { captureLink: { token: 'x' } } as never;

describe('DEMO_SEED_RECORDS', () => {
  it('false: the reset seeds no records (empty inbox) and touches no database', async () => {
    const seedRecords = await seedRecordsFor('false');
    await expect(seedRecords(seed)).resolves.toEqual({ seeded: [], missing: [] });
    // The first import loads the whole demo-reset module graph (prisma, pg-boss): slow under a parallel run.
  }, 30_000);
});
