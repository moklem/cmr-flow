import { expect, test, type Page } from '@playwright/test';
import { addPhoto, reachPages, waitForConfirm, withDb } from './helpers';
import { E2E_CLERK } from './office-users';

// Plan 01-12. Two reports from a walk through the hosted phone flow:
//  1. "it sends the picture to the back office at step 3 and again at step 4": the upload before the
//     confirm screen is by design; it must stay ONE record (confirming adds version 2) and the
//     office must be told that the phone has not confirmed yet.
//  2. "some fields only have a check mark": every key field offers an Edit control (FR-B-17).

type Leaf = { value: unknown; confidence: number; source: string };
type Data = { delivery: { place: { countryIso2: Leaf; city: Leaf } }; consignee: { name: Leaf } };

async function recordCount(): Promise<number> {
  return withDb(async (db) => Number((await db.query<{ n: string }>('SELECT count(*) AS n FROM "CmrRecord"')).rows[0]!.n));
}

async function newestRecord() {
  return withDb(async (db) => {
    const res = await db.query<{ id: string; publicId: string; currentVersion: number; reviewStatus: string }>(
      'SELECT id, "publicId", "currentVersion", "reviewStatus" FROM "CmrRecord" ORDER BY "createdAt" DESC LIMIT 1',
    );
    return res.rows[0]!;
  });
}

async function sendAndReachConfirm(page: Page, fileName: string) {
  await reachPages(page);
  await addPhoto(page, fileName);
  await page.getByRole('button', { name: /Send CMR/ }).click();
  await waitForConfirm(page);
}

async function confirmSend(page: Page) {
  await page.getByRole('checkbox', { name: /Box 24 on this page shows the receiver/ }).check();
  await page.getByRole('button', { name: 'Confirm and send' }).click();
  await expect(page.getByRole('heading', { name: 'Sent. Thank you.' })).toBeVisible({ timeout: 30_000 });
}

test.describe('phone flow: one record, marked until confirmed', () => {
  test('upload, confirm screen and confirmation are one record with two versions; the office sees the marker until then', async ({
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

    const before = await recordCount();
    await sendAndReachConfirm(page, 'single-record.jpg');

    // Step 3 happened exactly once and created exactly one record, version 1 only.
    expect(uploads).toHaveLength(1);
    expect(await recordCount()).toBe(before + 1);
    const read = await newestRecord();
    expect(read.currentVersion).toBe(1);
    expect(read.reviewStatus).toBe('NEEDS_REVIEW');

    // The office already sees it, marked as waiting for the phone (and not twice).
    const office = await browser.newPage({ baseURL: 'http://localhost:3100', viewport: { width: 1280, height: 800 } });
    try {
      await office.goto('/login');
      await office.getByLabel('Username').fill(E2E_CLERK.username);
      await office.getByLabel('Password', { exact: true }).fill(E2E_CLERK.password);
      await office.getByRole('button', { name: 'Log in', exact: true }).click();
      await expect(office).toHaveURL(/\/inbox$/);
      await office.goto(`/inbox?q=${read.publicId}`);
      await expect(office.getByTestId('inbox-row')).toHaveCount(1);
      await expect(office.getByTestId('inbox-row').getByTestId('awaiting-phone')).toHaveText('Awaiting phone confirmation');
      await office.goto(`/cmr/${read.id}`);
      await expect(office.getByTestId('awaiting-phone')).toBeVisible();

      // Step 4: Confirm and send. Still one record; the second version is added to it.
      await confirmSend(page);
      expect(confirms).toHaveLength(1);
      expect(uploads).toHaveLength(1);
      expect(await recordCount()).toBe(before + 1);
      const done = await newestRecord();
      expect(done.id).toBe(read.id);
      expect(done.currentVersion).toBe(2);

      await office.goto(`/inbox?q=${read.publicId}&status=ALL`);
      await expect(office.getByTestId('inbox-row')).toHaveCount(1);
      await expect(office.getByTestId('awaiting-phone')).toHaveCount(0);
      await office.goto(`/cmr/${read.id}`);
      await expect(office.getByTestId('awaiting-phone')).toHaveCount(0);
    } finally {
      await office.close();
    }
  });
});

test.describe('confirm screen: every key field can be edited (FR-B-17)', () => {
  test('a high-confidence field has an Edit control, and the edit lands in version 2 as user / 1.0', async ({ page }) => {
    await sendAndReachConfirm(page, 'edit-high-confidence.jpg');

    // The mock "generic" read is sure about the delivery country (0.9): calm row, still editable.
    const country = page.locator('[data-testid="confirm-row"][data-path="delivery.place.countryIso2"]');
    await expect(country).toHaveAttribute('data-tone', 'ok');
    await expect(country).toContainText('DE');
    // Every row has an Edit button with a 48 px target.
    const rows = page.getByTestId('confirm-row');
    const n = await rows.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      const edit = rows.nth(i).getByRole('button', { name: /^Edit / });
      await expect(edit).toHaveCount(1);
      const box = (await edit.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(47.5);
      expect(box.width).toBeGreaterThanOrEqual(47.5);
    }

    // Saving the stored value again is not an edit.
    await country.getByRole('button', { name: 'Edit Delivery country' }).click();
    await country.getByLabel('Delivery country').fill('de');
    await country.getByRole('button', { name: 'Save change' }).click();
    await expect(country).not.toContainText('Changed by you');

    // A real edit.
    await country.getByRole('button', { name: 'Edit Delivery country' }).click();
    await country.getByLabel('Delivery country').fill('at');
    await country.getByRole('button', { name: 'Save change' }).click();
    await expect(country).toContainText('AT');
    await expect(country).toContainText('Changed by you');

    await confirmSend(page);
    const rec = await newestRecord();
    expect(rec.currentVersion).toBe(2);

    const v = await withDb(async (db) => {
      const res = await db.query<{ versionNo: number; reason: string; data: Data }>(
        'SELECT "versionNo", reason, data FROM "CmrVersion" WHERE "cmrId" = $1 ORDER BY "versionNo"',
        [rec.id],
      );
      const ev = await db.query<{ payload: { paths: string[] } }>(
        `SELECT payload FROM "AuditEvent" WHERE "cmrId" = $1 AND type = 'confirmed'`,
        [rec.id],
      );
      return { versions: res.rows, confirmed: ev.rows[0]!.payload };
    });
    expect(v.versions.map((x) => x.reason)).toEqual(['extracted', 'user_confirmed']);
    const [v1, v2] = [v.versions[0]!.data, v.versions[1]!.data];
    expect(v2.delivery.place.countryIso2).toEqual({ value: 'AT', confidence: 1, source: 'user' });
    // Only the edited field changed source and confidence; the others keep what the model said.
    expect(v2.consignee.name).toEqual(v1.consignee.name);
    expect(v2.delivery.place.city).toEqual(v1.delivery.place.city);
    expect(v.confirmed.paths).toEqual(['delivery.place.countryIso2']);
  });
});
