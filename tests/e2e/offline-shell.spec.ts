import { randomBytes } from 'node:crypto';
import { expect, test, type Page, type Request } from '@playwright/test';
import { addPage, captureToken, tickSignature, withDb } from './helpers';

// NFR-03, D-20: the capture page reopens without signal from ONE token-free cached shell. The token
// comes from the browser location, so a shell stored on a visit of token A can never upload for B.
// Chromium only: Playwright WebKit has limited service worker support (the queue itself is covered
// on every project by capture-offline.spec.ts).

type StoredItem = { captureKey: string; status: string; meta: { captureToken: string } };

async function readQueue(page: Page): Promise<StoredItem[]> {
  return page.evaluate(
    () =>
      new Promise<StoredItem[]>((resolve, reject) => {
        const open = indexedDB.open('cmrflow');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const req = db.transaction('captures').objectStore('captures').getAll();
          req.onsuccess = () => {
            db.close();
            resolve(req.result as StoredItem[]);
          };
          req.onerror = () => reject(req.error);
        };
      }),
  );
}

/** Every key of every Cache Storage cache, as { cache, path, url }. */
async function cacheEntries(page: Page): Promise<Array<{ cache: string; path: string; url: string }>> {
  return page.evaluate(async () => {
    const out: Array<{ cache: string; path: string; url: string }> = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) out.push({ cache: name, path: new URL(req.url).pathname, url: req.url });
    }
    return out;
  });
}

test.describe('offline shell of the capture page', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Service worker behaviour is asserted on Chromium only');

  test('reopens offline for two tokens, each upload keeps its own token, and no token or API data is cached', async ({
    page,
    context,
  }) => {
    const tokenA = captureToken();
    const tokenB = randomBytes(32).toString('base64url');
    await withDb((db) =>
      db.query('INSERT INTO "CaptureLink" (token, label) VALUES ($1, $2)', [tokenB, 'E2E dock B']),
    );

    // Successful uploads only (an offline attempt fails and never reaches the response event).
    const uploads: Array<{ token: string | undefined }> = [];
    page.on('response', async (res) => {
      const req: Request = res.request();
      if (req.method() !== 'POST' || !req.url().endsWith('/api/internal/captures') || res.status() >= 300) return;
      uploads.push({ token: req.headers()['x-capture-token'] });
    });

    // Online first visit of A: the name once, then the worker installs and a reload lets it see a navigation.
    await page.goto(`/s/${tokenA}?order=SHELL-A`);
    await page.getByLabel('Your name').fill('Shell Driver');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('button', { name: 'Next' })).toBeVisible();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    await expect
      .poll(async () => (await cacheEntries(page)).some((e) => e.cache === 'field-shell' && e.path === '/s/_shell'))
      .toBe(true);

    // Offline: the capture UI opens for A and for B, and the address bar keeps the requested token.
    await context.setOffline(true);
    for (const [token, order] of [
      [tokenA, 'SHELL-A'],
      [tokenB, 'SHELL-B'],
    ] as const) {
      await page.goto(`/s/${token}?order=${order}`);
      expect(page.url().endsWith(`/s/${token}?order=${order}`)).toBe(true);
      await page.getByRole('button', { name: 'Next' }).click();
      await addPage(page, `shell-${order}.jpg`);
      await tickSignature(page);
      await page.getByRole('button', { name: /Send CMR/ }).click();
      await expect(
        page.getByRole('status').filter({ hasText: 'Waiting for signal. We will send this automatically.' }),
      ).toBeVisible();
      expect(page.url().endsWith(`/s/${token}?order=${order}`)).toBe(true);
    }

    const queued = await readQueue(page);
    expect(queued.map((q) => q.meta.captureToken).sort()).toEqual([tokenA, tokenB].sort());

    // Signal back: each upload goes out with its own token.
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => uploads.length, { timeout: 30_000 }).toBe(2);
    expect(uploads.map((u) => u.token).sort()).toEqual([tokenA, tokenB].sort());
    const captureKeys = queued.map((q) => q.captureKey);
    const rows = await withDb((db) =>
      db.query<{ token: string; hint: string | null }>(
        `SELECT "captureLinkToken" AS token, meta->>'orderHint' AS hint FROM "CmrRecord" WHERE "captureKey" = ANY($1)`,
        [captureKeys],
      ),
    );
    // Two records, each with its own capture link and its own order hint (the query of the requested URL).
    expect(rows.rows).toHaveLength(2);
    const byToken = new Map(rows.rows.map((r) => [r.token, r.hint]));
    expect(byToken.get(tokenA)).toBe('SHELL-A');
    expect(byToken.get(tokenB)).toBe('SHELL-B');

    // Nothing with data or a token is in Cache Storage.
    const entries = await cacheEntries(page);
    for (const e of entries) {
      expect(e.path.startsWith('/api/')).toBe(false);
      expect(e.path.startsWith('/status/')).toBe(false);
      expect(e.path.startsWith('/v/')).toBe(false);
      expect(e.url).not.toContain(tokenA);
      expect(e.url).not.toContain(tokenB);
    }
    const shellKeys = entries.filter((e) => e.cache === 'field-shell').map((e) => e.path);
    expect(shellKeys.length).toBeGreaterThan(0);
    for (const k of shellKeys) expect(['/s/_shell', '/a/_shell']).toContain(k);
  });
});
