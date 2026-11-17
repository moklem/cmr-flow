import { expect, test } from '@playwright/test';

// CSP (plan 03-04, lib/security/headers.ts): /api-docs runs under the app CSP; security-headers.spec.ts
// checks that it raises no violation.

test('GET /api/v1/openapi.json serves an OpenAPI 3.1 document without a key', async ({ request }) => {
  const res = await request.get('/api/v1/openapi.json');
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(String(body.openapi).startsWith('3.1')).toBe(true);
  expect(Object.keys(body.paths).length).toBeGreaterThan(10);
  expect(Object.keys(body.webhooks)).toContain('cmr.approved');
});

test('/api-docs renders the reference and only talks to the app origin', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const foreign = new Set<string>();
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return;
    if (url.origin !== origin) foreign.add(url.origin);
  });

  await page.goto('/api-docs');
  await expect(page.getByText('CMR Flow API').first()).toBeVisible({ timeout: 20_000 });
  await page.waitForLoadState('networkidle');
  expect([...foreign]).toEqual([]);
});
