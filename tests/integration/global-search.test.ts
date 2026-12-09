import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { createCmr, mutate } from '@/lib/cmr/service';
import { searchRecords } from '@/lib/office/global-search';
import { captureInput, TEST_URL } from './helpers';

process.env.DATABASE_URL = TEST_URL;
const db = createPrismaClient(TEST_URL, 8);
const SYSTEM = { kind: 'system', label: 'system' } as const;

const tag = 'GS' + Date.now();
const ids: Record<string, string> = {};

async function make(key: string, status: 'NEEDS_REVIEW' | 'REJECTED', extra: Record<string, unknown>) {
  const { record } = await createCmr(captureInput(), { db });
  ids[key] = record.id;
  await mutate(
    record.id,
    SYSTEM,
    () => ({ events: [], projection: { reviewStatus: status, pipelineState: 'DONE', ...extra } }),
    { db },
  );
}

describe('records-wide search (global search box)', () => {
  beforeAll(async () => {
    await getBoss();
    await make('review', 'NEEDS_REVIEW', { consigneeName: `${tag} Alpha GmbH`, orderRef: 'DSV-RD-2026-100777' });
    await make('rejected', 'REJECTED', { consigneeName: `${tag} Beta BV`, deliveryCity: 'Kraków' });
    // A value that exists only inside the stored CMR content, not in a projection column.
    await make('json', 'NEEDS_REVIEW', { extraction: { box1: { value: `${tag} Sender Zeta`, confidence: 0.9 } } });
  });

  afterAll(async () => {
    await (await getBoss()).stop({ graceful: false });
    await db.$disconnect();
  });

  it('finds records of every status, not just the open tab', async () => {
    const { hits } = await searchRecords(tag, 20, db);
    const found = hits.map((h) => h.id);
    expect(found).toEqual(expect.arrayContaining([ids.review, ids.rejected, ids.json]));
  });

  it('finds a value that lives only in the CMR content, and never matches a field name', async () => {
    const byValue = await searchRecords('Sender Zeta', 20, db);
    expect(byValue.hits.map((h) => h.id)).toContain(ids.json);
    const byKey = await searchRecords('confidence', 20, db);
    expect(byKey.hits.map((h) => h.id)).not.toContain(ids.json);
  });

  it('matches an order number regardless of dashes, spaces and case', async () => {
    for (const q of ['dsv-rd-2026-100777', 'DSV RD 2026 100777', 'dsvrd2026100777']) {
      const { hits } = await searchRecords(q, 20, db);
      expect(hits.map((h) => h.id)).toContain(ids.review);
    }
  });

  it('matches the city case-insensitively and treats % and _ literally', async () => {
    expect((await searchRecords('KRAKÓW', 20, db)).hits.map((h) => h.id)).toContain(ids.rejected);
    const wild = await searchRecords('%%', 20, db);
    expect(wild.hits).toHaveLength(0);
  });

  it('reports hasMore when there are more matches than the limit', async () => {
    const { hits, hasMore } = await searchRecords(tag, 2, db);
    expect(hits).toHaveLength(2);
    expect(hasMore).toBe(true);
  });
});
