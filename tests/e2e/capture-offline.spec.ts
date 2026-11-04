import { expect, test, type Page } from '@playwright/test';
import { addPhoto, reachPages, tickAttestation, withDb } from './helpers';

const RECEIPT = /CMR-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}/;

type StoredItem = { captureKey: string; status: string; pages: unknown[]; attempts: number };

/** Reads the phone-side queue straight from IndexedDB (FR-B-08). */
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

async function countRecords(captureKey: string): Promise<number> {
  return withDb(async (db) => {
    const res = await db.query<{ n: string }>('SELECT count(*) AS n FROM "CmrRecord" WHERE "captureKey" = $1', [
      captureKey,
    ]);
    return Number(res.rows[0]!.n);
  });
}

test.describe('offline capture queue', () => {
  test('a capture sent without signal is stored, then uploaded exactly once when the signal returns', async ({
    page,
    context,
  }) => {
    await reachPages(page);
    await addPhoto(page, 'offline.jpg');

    await context.setOffline(true);
    await tickAttestation(page);
    await page.getByRole('button', { name: /Send CMR/ }).click();

    await expect(page.getByRole('status').filter({ hasText: 'Waiting for signal. We will send this automatically.' })).toBeVisible();
    await expect(page.getByText('1 capture waiting.')).toBeVisible();
    await expect(page.getByText(RECEIPT)).toHaveCount(0);

    const queued = await readQueue(page);
    expect(queued).toHaveLength(1);
    expect(queued[0]!.status).toBe('QUEUED');
    expect(queued[0]!.pages).toHaveLength(1);
    const captureKey = queued[0]!.captureKey;
    expect(await countRecords(captureKey)).toBe(0);

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));

    // Acknowledged by the server: the receipt appears at once, with no reading or confirm screen.
    await expect(page.getByTestId('receipt-number')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(RECEIPT)).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Check these details' })).toHaveCount(0);
    expect(await countRecords(captureKey)).toBe(1);

    // The phone keeps the receipt but no photo bytes once the server acknowledged the upload.
    const after = await readQueue(page);
    expect(after).toHaveLength(1);
    expect(after[0]!.status).toBe('SENT');
    expect(after[0]!.pages).toHaveLength(0);

    // Still exactly one record.
    expect(await countRecords(captureKey)).toBe(1);
  });

  test('a lost response is retried with the same captureKey and creates exactly one record', async ({ page }) => {
    await reachPages(page);
    await addPhoto(page, 'lost-response.jpg');

    const statuses: number[] = [];
    await page.route('**/api/internal/captures', async (route) => {
      const response = await route.fetch();
      statuses.push(response.status());
      if (statuses.length === 1) {
        // The server processed the upload, but the phone never hears about it.
        await route.abort('failed');
      } else {
        await route.fulfill({ response });
      }
    });

    await tickAttestation(page);
    await page.getByRole('button', { name: /Send CMR/ }).click();
    await expect(page.getByText('Could not reach the server.')).toBeVisible();
    await expect(page.getByText(RECEIPT)).toHaveCount(0);

    // The jittered backoff timer (about 5 s) retries on its own; the replay is acknowledged and the
    // receipt appears once, without a reading or confirm screen.
    await expect(page.getByTestId('receipt-number')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(RECEIPT)).toHaveCount(1);

    // 201 for the first (lost) response, 200 for the replay of the same captureKey.
    expect(statuses).toEqual([201, 200]);
    const items = await readQueue(page);
    expect(items).toHaveLength(1);
    expect(await countRecords(items[0]!.captureKey)).toBe(1);
    expect(items[0]!.attempts).toBe(2);
  });
});
