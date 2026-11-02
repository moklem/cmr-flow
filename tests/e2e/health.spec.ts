import { expect, test } from '@playwright/test';

test('GET /api/health reports db ok and workers started', async ({ request }) => {
  const res = await request.get('/api/health');
  expect(res.status()).toBe(200);
  expect(res.headers()['cache-control']).toContain('no-store');
  const body = await res.json();
  expect(body).toMatchObject({ ok: true, db: true, boss: true, workers: true, mode: 'mock' });
});
