import { expect, test } from '@playwright/test';
import { addPhoto, reachPages, sendAndGetReceipt, waitForRecord, withDb } from './helpers';
import { E2E_CLERK } from './office-users';

// SPEC 24.4: one Send is one record with one version. The phone sends the photos once, shows the
// receipt at once and never calls a confirm route; the office sees the record in the Needs review
// queue, without any "awaiting phone" marker.
test.describe('phone flow: one send, one record, one version', () => {
  test('a single Send creates one record with one extracted version and appears in Needs review', async ({
    page,
    browser,
  }) => {
    const uploads: string[] = [];
    const confirms: string[] = [];
    page.on('request', (req) => {
      if (req.method() !== 'POST') return;
      const url = new URL(req.url());
      if (url.pathname === '/api/internal/captures') uploads.push(url.pathname);
      if (/^\/api\/internal\/captures\/[^/]+\/confirm$/.test(url.pathname)) confirms.push(url.pathname);
    });

    const before = await withDb(async (db) =>
      Number((await db.query<{ n: string }>('SELECT count(*) AS n FROM "CmrRecord"')).rows[0]!.n),
    );
    await reachPages(page);
    await addPhoto(page, 'single-record.jpg');
    const publicId = await sendAndGetReceipt(page);

    const row = await waitForRecord(publicId, { reviewStatus: 'NEEDS_REVIEW' });
    expect(uploads).toHaveLength(1);
    expect(confirms).toHaveLength(0);
    const after = await withDb(async (db) => ({
      records: Number((await db.query<{ n: string }>('SELECT count(*) AS n FROM "CmrRecord"')).rows[0]!.n),
      versions: (
        await db.query<{ reason: string }>('SELECT reason FROM "CmrVersion" WHERE "cmrId" = $1 ORDER BY "versionNo"', [
          row.id,
        ])
      ).rows.map((v) => v.reason),
    }));
    expect(after.records).toBe(before + 1);
    expect(after.versions).toEqual(['extracted']);
    expect(row.currentVersion).toBe(1);

    // The office sees it in the default Needs review queue, with no "awaiting phone" marker.
    const office = await browser.newPage({ baseURL: 'http://localhost:3100', viewport: { width: 1280, height: 800 } });
    try {
      await office.goto('/login');
      await office.getByLabel('Username').fill(E2E_CLERK.username);
      await office.getByLabel('Password', { exact: true }).fill(E2E_CLERK.password);
      await office.getByRole('button', { name: 'Log in', exact: true }).click();
      await expect(office).toHaveURL(/\/inbox$/);
      await office.goto(`/inbox?q=${publicId}`);
      await expect(office.getByTestId('inbox-row')).toHaveCount(1);
      await expect(office.getByTestId('awaiting-phone')).toHaveCount(0);
      await office.goto(`/cmr/${row.id}`);
      await expect(office.getByTestId('record-title')).toHaveText(publicId);
      await expect(office.getByTestId('awaiting-phone')).toHaveCount(0);
    } finally {
      await office.close();
    }
  });
});
