import { expect, test, type Page } from '@playwright/test';
import {
  addPage,
  addPhoto,
  captureToken,
  confirmPhoto,
  dismissContactSheet,
  expectNoVerticalScroll,
  pageOrder,
  primaryBottom,
  reachPages,
  recordByPublicId,
  sendAndGetReceipt,
  smallTargets,
  tickSignature,
  waitForRecord,
  withDb,
} from './helpers';
import { E2E_CLERK } from './office-users';

// SPEC 24.6/24.7: right after each photo the driver sees Screen A (the whole photo that can be
// zoomed, four requirements, one tick per photo), then Screen B (pages and the one
// signature tick). The signature tick belongs to the exact pages on screen. The claim is recorded
// in the hash-chained captured event and shown to the clerk. No screen scrolls and the primary
// button sits at the same place on every screen.

const sendButton = (page: Page) => page.getByRole('button', { name: /Send CMR/ });
const nextButton = (page: Page) => page.getByRole('button', { name: 'Next', exact: true });
const signature = (page: Page) => page.getByTestId('signature-checkbox');

test.describe('driver photo check (Screen A)', () => {
  test('shows the whole photo with zoom, the requirements and a gated Next', async ({
    page,
  }) => {
    await reachPages(page);
    await addPhoto(page, 'a.jpg');

    await expect(page.getByRole('heading', { name: 'Check your photo' })).toBeVisible();
    for (const text of [
      'Whole CMR in view, all 4 edges visible',
      'Text is sharp, not blurry',
      'Bright, no dark areas, glare or shadows',
      'Nothing covered by fingers or objects',
    ]) {
      await expect(page.getByRole('listitem').filter({ hasText: text })).toBeVisible();
    }
    await expect(page.getByTestId('quality-checkbox')).not.toBeChecked();
    await expect(nextButton(page)).toBeDisabled();
    await expect(page.getByTestId('check-hint')).toHaveText('Tick the box to continue');

    // The photo can be looked at closer: the zoom buttons change the zoom, reset returns to the whole photo.
    const image = page.getByTestId('photo-preview-image');
    await expect(image).toHaveAttribute('data-zoom', '1');
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(image).not.toHaveAttribute('data-zoom', '1');
    await page.getByRole('button', { name: 'Reset zoom' }).click();
    await expect(image).toHaveAttribute('data-zoom', '1');

    expect(await smallTargets(page)).toEqual([]);

    await page.getByTestId('quality-checkbox').check();
    await expect(nextButton(page)).toBeEnabled();
    await expect(page.getByTestId('check-hint')).toHaveCount(0);
  });

  test('Retake drops the photo, opens the camera and adds nothing', async ({ page }) => {
    await reachPages(page);
    await addPhoto(page, 'a.jpg');

    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Retake photo' }).click(),
    ]);
    expect(chooser.isMultiple()).toBe(false);

    // The camera was cancelled: no photo check, no page, back on the empty screen.
    await expect(page.getByTestId('photo-check')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'No photos yet' })).toBeVisible();
    await expect(page.locator('li[data-file-name]')).toHaveCount(0);
  });
});

test.describe('driver pages and signature (Screen B)', () => {
  test('one signature checkbox gates Send, with a visible hint', async ({ page }) => {
    await reachPages(page);
    await addPage(page, 'a.jpg');

    await expect(signature(page)).toHaveCount(1);
    await expect(signature(page)).not.toBeChecked();
    await expect(sendButton(page)).toBeDisabled();
    await expect(page.getByTestId('send-hint')).toHaveText('Tick the signature box to send');

    await tickSignature(page);
    await expect(signature(page)).toBeChecked();
    await expect(sendButton(page)).toBeEnabled();
    await expect(page.getByTestId('send-hint')).toHaveCount(0);
  });

  test('the signature tick resets when the pages change: add, reorder, remove, undo', async ({ page }) => {
    await reachPages(page);
    await addPage(page, 'a.jpg');
    await tickSignature(page);

    // Add another page leads through Screen A again; the new page needs its own photo tick.
    await page.getByRole('button', { name: 'Add another page' }).click();
    await addPage(page, 'b.jpg');
    await expect(signature(page)).not.toBeChecked();
    await expect(sendButton(page)).toBeDisabled();

    await tickSignature(page);
    await expect(sendButton(page)).toBeEnabled();
    await page.getByRole('button', { name: 'Show page 2' }).click();
    await page.getByRole('button', { name: 'Earlier' }).click();
    await expect(signature(page)).not.toBeChecked();
    await expect(sendButton(page)).toBeDisabled();

    await tickSignature(page);
    await expect(sendButton(page)).toBeEnabled();
    await page.getByRole('button', { name: 'Remove' }).click();
    await expect(signature(page)).not.toBeChecked();
    await expect(sendButton(page)).toBeDisabled();

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('li[data-file-name]')).toHaveCount(2);
    await expect(signature(page)).not.toBeChecked();
    await expect(sendButton(page)).toBeDisabled();
  });

  test('the claim is recorded in the captured event and shown to the clerk', async ({ page }) => {
    await reachPages(page);
    await addPhoto(page, 'a.jpg');
    const publicId = await sendAndGetReceipt(page);

    const payload = await withDb(async (db) => {
      const res = await db.query<{ payload: { attestation: Record<string, unknown> } }>(
        `SELECT e.payload FROM "AuditEvent" e JOIN "CmrRecord" r ON r.id = e."cmrId"
         WHERE r."publicId" = $1 AND e.type = 'captured'`,
        [publicId],
      );
      return res.rows[0]!.payload;
    });
    expect(payload.attestation).toEqual({
      qualityOk: true,
      signed: true,
      moment: 'DELIVERY_POD',
      at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
    });
    // The typed name is not in the hash-chained event (WR-04); the office block below reads it from meta.
    expect(JSON.stringify(payload)).not.toContain('Flow Driver');

    const row = await waitForRecord(publicId, { reviewStatus: 'NEEDS_REVIEW' });
    expect((await recordByPublicId(publicId)).id).toBe(row.id);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/login');
    await page.getByLabel('Username').fill(E2E_CLERK.username);
    await page.getByLabel('Password', { exact: true }).fill(E2E_CLERK.password);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(page).toHaveURL(/\/inbox$/);
    await page.goto(`/cmr/${row.id}`);
    const block = page.getByTestId('driver-attestation');
    await expect(block).toContainText('Driver confirmed');
    await expect(block).toContainText('Flow Driver');
    await expect(block).toContainText('Signed and stamped by the receiver (box 24)');
  });

  test('the pickup moment asks for the sender and driver signatures (boxes 22 and 23)', async ({ page }) => {
    await page.goto('/s/' + captureToken());
    await page.getByLabel('Your name').fill('Flow Driver');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('radio', { name: /Pickup/ }).click();
    await page.getByRole('button', { name: 'Next' }).click();
    await addPage(page, 'pickup.jpg');
    await expect(page.locator('label:has([data-testid="signature-checkbox"])')).toContainText('boxes 22 and 23');
  });
});

test.describe('going back and retaking (SPEC 24.7)', () => {
  test('breadcrumbs show where the driver is and lead back without losing the photos', async ({ page }) => {
    await page.goto('/s/' + captureToken());
    const crumbs = page.getByTestId('breadcrumbs');
    await expect(crumbs.locator('[aria-current="step"]')).toHaveText('Name');
    await page.getByLabel('Your name').fill('Flow Driver');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(crumbs.locator('[aria-current="step"]')).toHaveText('Type');
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(crumbs.locator('[aria-current="step"]')).toHaveText('Photo');

    await addPage(page, 'a.jpg');
    await expect(crumbs.locator('[aria-current="step"]')).toHaveText('Send');

    // Back to Type and forward again: the page is still there.
    await crumbs.getByRole('button', { name: 'Type' }).click();
    await expect(page.getByRole('heading', { name: 'What are you photographing?' })).toBeVisible();
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByTestId('pages-screen')).toBeVisible();
    await expect(page.locator('li[data-file-name="a.jpg"]')).toHaveCount(1);

    // Photo check of a second page: Send in the breadcrumbs drops it and returns to the pages.
    await page.getByRole('button', { name: 'Add another page' }).click();
    await addPhoto(page, 'b.jpg');
    await expect(crumbs.locator('[aria-current="step"]')).toHaveText('Photo');
    await crumbs.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByTestId('pages-screen')).toBeVisible();
    await expect(page.locator('li[data-file-name]')).toHaveCount(1);
  });

  test('Retake on the pages screen replaces the selected page', async ({ page }) => {
    await reachPages(page);
    await addPage(page, 'a.jpg');
    await page.getByRole('button', { name: 'Add another page' }).click();
    await addPage(page, 'b.jpg');
    await tickSignature(page);

    // Retake page 2 (the selected one): a new photo, the photo check again, then it replaces b.jpg.
    await page.getByRole('button', { name: 'Retake', exact: true }).click();
    await addPhoto(page, 'b2.jpg');
    await confirmPhoto(page);
    expect(await pageOrder(page)).toEqual(['a.jpg', 'b2.jpg']);
    // The signature tick belongs to the exact pages: it was cleared by the replacement.
    await expect(signature(page)).not.toBeChecked();
    await expect(sendButton(page)).toBeDisabled();
  });
});

// No scrolling and the thumb stays put (SPEC 24.6). The photo gets at least about a third of the
// viewport height: the text is compact, the photo is not.
const VIEWPORTS: { name: string; size: { width: number; height: number } | null; minPhoto: number; minPages: number }[] = [
  { name: '360x640', size: { width: 360, height: 640 }, minPhoto: 220, minPages: 200 },
  { name: '390x844', size: { width: 390, height: 844 }, minPhoto: 300, minPages: 380 },
  { name: 'Pixel 7 (412x915)', size: null, minPhoto: 300, minPages: 380 },
];

test.describe('no scrolling and the primary button stays at the same place', () => {
  for (const vp of VIEWPORTS) {
    test(`all driver screens fit at ${vp.name}`, async ({ page }) => {
      if (vp.size) await page.setViewportSize(vp.size);
      await page.goto('/s/' + captureToken());
      const bottoms: Record<string, number> = {};

      await expect(page.getByRole('heading', { name: 'Choose your language' })).toBeVisible();
      await expectNoVerticalScroll(page, 'language');
      bottoms.Continue = await primaryBottom(page, 'Continue');
      await page.getByLabel('Your name').fill('Flow Driver');
      await page.getByRole('button', { name: 'Continue' }).click();

      await expect(page.getByRole('heading', { name: 'What are you photographing?' })).toBeVisible();
      await expectNoVerticalScroll(page, 'moment');
      bottoms.MomentNext = await primaryBottom(page, 'Next');
      await page.getByRole('button', { name: 'Next' }).click();

      await expect(page.getByTestId('empty-screen')).toBeVisible();
      await expectNoVerticalScroll(page, 'empty');
      bottoms.TakePhoto = await primaryBottom(page, 'Take photo');

      await addPhoto(page, 'fit.jpg');
      await expectNoVerticalScroll(page, 'photo check');
      bottoms.PhotoNext = await primaryBottom(page, 'Next');
      const photo = await page.getByTestId('photo-preview').boundingBox();
      console.log(`photo area at ${vp.name}: ${Math.round(photo!.height)} px high of ${page.viewportSize()!.height}`);
      expect(photo!.height, `photo area at ${vp.name}`).toBeGreaterThanOrEqual(vp.minPhoto);
      await confirmPhoto(page);

      await expectNoVerticalScroll(page, 'pages and signature');
      const big = await page.getByTestId('pages-preview').boundingBox();
      console.log(`pages preview at ${vp.name}: ${Math.round(big!.height)} px high of ${page.viewportSize()!.height}`);
      expect(big!.height, `pages preview at ${vp.name}`).toBeGreaterThanOrEqual(vp.minPages);
      bottoms.Send = await primaryBottom(page, /Send CMR/);
      expect(await smallTargets(page)).toEqual([]);
      await tickSignature(page);
      await sendButton(page).click();

      await expect(page.getByTestId('receipt-number')).toBeVisible({ timeout: 15_000 });
      // The receipt itself is measured here; the contact sheet over it has its own spec (driver-contact).
      await dismissContactSheet(page);
      await expect(page.getByTestId('verify-qr')).toBeVisible();
      await expectNoVerticalScroll(page, 'receipt');
      bottoms.ScanNext = await primaryBottom(page, 'Scan next CMR');
      expect(await smallTargets(page)).toEqual([]);

      const values = Object.values(bottoms);
      expect(
        Math.max(...values) - Math.min(...values),
        `bottom edge of the primary button per screen at ${vp.name}: ${JSON.stringify(bottoms)}`,
      ).toBeLessThanOrEqual(2);
    });
  }

  test('four pages with the undo row still fit at 360x640', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await reachPages(page);
    await addPage(page, 'p1.jpg');
    for (const name of ['p2.jpg', 'p3.jpg', 'p4.jpg']) {
      await page.getByRole('button', { name: 'Add another page' }).click();
      await addPage(page, name);
    }
    await expect(page.getByText('Maximum 4 pages')).toBeVisible();
    await expectNoVerticalScroll(page, 'four pages');
    await page.getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByText('Page removed.')).toBeVisible();
    await expectNoVerticalScroll(page, 'four pages with undo row');
    expect(await smallTargets(page)).toEqual([]);
  });
});
