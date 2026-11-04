import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import {
  addPage,
  addPhoto,
  captureToken,
  confirmPhoto,
  pageOrder,
  reachPages,
  sendAndGetReceipt,
  smallTargets,
  waitForRecord,
  withDb,
} from './helpers';

test.describe('capture flow', () => {
  test('moment is preselected, pages can be reordered, removed and restored', async ({ page }) => {
    await page.goto('/s/' + captureToken());
    await expect(page.getByRole('heading', { name: 'Choose your language' })).toBeVisible();
    await page.getByLabel('Your name').fill('Flow Driver');
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(page.getByRole('heading', { name: 'What are you photographing?' })).toBeVisible();
    await expect(page.getByRole('radio', { name: /Delivery \(signed by receiver\)/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.getByRole('button', { name: 'Next' }).click();

    await addPage(page, 'a.jpg');
    for (const name of ['b.jpg', 'c.jpg']) {
      await page.getByRole('button', { name: 'Add another page' }).click();
      await addPage(page, name);
    }
    expect(await pageOrder(page)).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);

    // Select page 3 and move it earlier: a, c, b
    await page.getByRole('button', { name: 'Show page 3' }).click();
    await page.getByRole('button', { name: 'Earlier' }).click();
    expect(await pageOrder(page)).toEqual(['a.jpg', 'c.jpg', 'b.jpg']);
    await page.getByRole('button', { name: 'Show page 1' }).click();
    await expect(page.getByText('Page 1 of 3')).toBeVisible();

    // Remove selected page 1, then undo within 6 s: back to a, c, b
    await page.getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByText('Page removed.')).toBeVisible();
    expect(await pageOrder(page)).toEqual(['c.jpg', 'b.jpg']);
    await page.getByRole('button', { name: 'Undo' }).click();
    expect(await pageOrder(page)).toEqual(['a.jpg', 'c.jpg', 'b.jpg']);
    await expect(page.getByText('Page removed.')).toBeHidden();

    // Fourth page disables Add another page
    await page.getByRole('button', { name: 'Add another page' }).click();
    await addPage(page, 'd.jpg');
    await expect(page.getByRole('button', { name: 'Add another page' })).toBeDisabled();
    await expect(page.getByText('Maximum 4 pages')).toBeVisible();

    // Touch targets in the field flow (UI-SPEC: at least 48 px). The checkbox itself is small by
    // design; its whole label row is the touch target (SPEC 24.5), so the row is measured instead.
    expect(await smallTargets(page)).toEqual([]);
  });

  test('language and name survive a reload', async ({ page }) => {
    await page.goto('/s/' + captureToken());
    await page.getByRole('radio', { name: 'Deutsch' }).click();
    await expect(page.getByRole('heading', { name: 'Sprache wählen' })).toBeVisible();
    await page.getByLabel('Ihr Name').fill('Persist Fahrer');
    await page.getByRole('button', { name: 'Weiter' }).click();
    await expect(page.getByRole('heading', { name: 'Was fotografieren Sie?' })).toBeVisible();

    await page.reload();
    // The language step is skipped on the second visit and the language is kept.
    await expect(page.getByRole('heading', { name: 'Was fotografieren Sie?' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  });

  test('empty name shows the validation message', async ({ page }) => {
    await page.goto('/s/' + captureToken());
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Please enter your name so we know who sent this.')).toBeVisible();
    await expect(page.getByLabel('Your name')).toBeFocused();
  });
  test('a bad photo is blocked by the gate: Retake and Escape add nothing, keeping it takes two deliberate steps', async ({
    page,
  }) => {
    await reachPages(page);
    const blurred = readFileSync(path.resolve('fixtures/cmr-images/skeleton-blurred.jpg'));
    const pick = () =>
      page.locator('input[type=file]').setInputFiles({ name: 'blurred.jpg', mimeType: 'image/jpeg', buffer: blurred });
    const sheet = page.getByRole('dialog', { name: 'Photo is blurry. Take it again?' });

    // Retake is the primary action and the photo is not added.
    await pick();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Retake photo' })).toBeFocused();
    await expect(sheet.getByRole('button', { name: 'Send anyway' })).toBeVisible();
    await expect(page.locator('li[data-file-name]')).toHaveCount(0);
    await expect(page.getByTestId('photo-check')).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Retake photo' }).click();
    await expect(sheet).toBeHidden();
    await expect(page.locator('li[data-file-name]')).toHaveCount(0);
    await expect(page.getByTestId('photo-check')).toHaveCount(0);

    // Escape means Retake, too.
    await pick();
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(page.locator('li[data-file-name]')).toHaveCount(0);
    await expect(page.getByTestId('photo-check')).toHaveCount(0);

    // Send anyway alone adds nothing: a second, explicit step follows.
    await pick();
    await sheet.getByRole('button', { name: 'Send anyway' }).click();
    const keep = page.getByRole('dialog', { name: 'Keep a photo that may be unreadable?' });
    await expect(keep).toBeVisible();
    await expect(keep.getByRole('button', { name: 'Retake photo' })).toBeFocused();
    await expect(page.locator('li[data-file-name]')).toHaveCount(0);
    await expect(page.getByTestId('photo-check')).toHaveCount(0);

    // Yes, keep this photo shows it on the photo check screen with a visible quality warning; it is
    // a page only after the photo tick and Next, and the warning stays visible on the pages screen.
    await keep.getByRole('button', { name: 'Yes, keep this photo' }).click();
    const check = page.locator('[data-testid="photo-check"][data-file-name="blurred.jpg"]');
    await expect(check).toBeVisible();
    await expect(check.getByText('Quality check failed:')).toBeVisible();
    await expect(page.locator('li[data-file-name]')).toHaveCount(0);
    await confirmPhoto(page);
    await expect(page.locator('li[data-file-name="blurred.jpg"]')).toHaveCount(1);
    await expect(page.getByTestId('pages-screen').getByText('Quality check failed:')).toBeVisible();

    const publicId = await sendAndGetReceipt(page);
    const payload = await withDb(async (db) => {
      const res = await db.query<{ payload: { qualityOverrides: { page: number; reason: string; metric?: number }[] } }>(
        `SELECT e.payload FROM "AuditEvent" e JOIN "CmrRecord" r ON r.id = e."cmrId"
         WHERE r."publicId" = $1 AND e.type = 'captured'`,
        [publicId],
      );
      return res.rows[0]!.payload;
    });
    expect(payload.qualityOverrides).toEqual([
      { page: 1, reason: 'blurry', metric: expect.any(Number) },
    ]);

    // Once the extraction finished the office sees the override as a flag.
    const row = await waitForRecord(publicId, { reviewStatus: 'NEEDS_REVIEW' });
    expect(row.flagCodes).toContain('QUALITY_OVERRIDE');
  });

  test('a large rotated photo is orientation-fixed, resized to 2400 px and re-encoded as JPEG', async ({ page }) => {
    // 4243x3000 pixels with EXIF orientation 6: shown upright it is 3000 wide and 4243 high.
    const big = await sharp(readFileSync(path.resolve('fixtures/cmr-images/skeleton-sample.jpg')))
      .resize(4243, 3000, { fit: 'fill' })
      .jpeg({ quality: 85 })
      .withMetadata({ orientation: 6 })
      .toBuffer();

    await reachPages(page);
    await addPhoto(page, 'IMG_0001.jpg', big);
    const publicId = await sendAndGetReceipt(page);

    const stored = await withDb(async (db) => {
      const res = await db.query<{ data: Buffer; mime: string }>(
        `SELECT b.data, f.mime FROM "FileRef" f JOIN "Blob" b ON b.id = f."blobId"
         JOIN "CmrRecord" r ON r.id = f."cmrId" WHERE r."publicId" = $1`,
        [publicId],
      );
      return res.rows[0]!;
    });
    expect(stored.mime).toBe('image/jpeg');
    const meta = await sharp(stored.data).metadata();
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(2400);
    // Portrait after the orientation fix, and the EXIF tag is gone (pixels are already upright).
    expect(meta.height!).toBeGreaterThan(meta.width!);
    expect(meta.orientation ?? 1).toBe(1);
  });
});
