import { expect, test } from '@playwright/test';

// CSP note (Phase 4, assumption A6): once a Content-Security-Policy header is added, /api-docs needs
// script-src 'self' 'unsafe-inline', style-src 'self' 'unsafe-inline', connect-src 'self',
// img-src 'self' data: blob: and font-src 'self'. Verify in a browser with the header on.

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
