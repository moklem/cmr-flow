import { expect, test, type Page } from '@playwright/test';
import {
  addPage,
  addPhoto,
  captureToken,
  confirmPhoto,
  expectNoVerticalScroll,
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

// SPEC 24.6: right after each photo the driver sees Screen A (the whole photo, a FIXED 3x magnifier
// at its bottom right, four requirements, one tick per photo), then Screen B (pages and the one
// signature tick). The signature tick belongs to the exact pages on screen. The claim is recorded
// in the hash-chained captured event and shown to the clerk. No screen scrolls and the primary
// button sits at the same place on every screen.

const sendButton = (page: Page) => page.getByRole('button', { name: /Send CMR/ });
const nextButton = (page: Page) => page.getByRole('button', { name: 'Next', exact: true });
const signature = (page: Page) => page.getByTestId('signature-checkbox');

test.describe('driver photo check (Screen A)', () => {
  test('shows the whole photo, a fixed magnifier at its bottom right, the requirements and a gated Next', async ({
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

    // Where the whole photo is drawn (object-contain) and where the magnifier is, in viewport pixels.
    const geometry = () =>
      page.evaluate(() => {
        const img = document.querySelector<HTMLImageElement>('[data-testid="photo-preview"] img')!;
        const lp = document.querySelector<HTMLElement>('[data-testid="photo-loupe"]')!;
        const r = img.getBoundingClientRect();
        const s = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
        const w = img.naturalWidth * s;
        const h = img.naturalHeight * s;
        const left = r.left + (r.width - w) / 2;
        const top = r.top + (r.height - h) / 2;
        const l = lp.getBoundingClientRect();
        return { left, top, w, h, loupeRight: l.right, loupeBottom: l.bottom, loupeW: l.width };
      });
    const g = await geometry();
    expect(Math.abs(g.left + g.w - g.loupeRight)).toBeLessThanOrEqual(16);
    expect(Math.abs(g.top + g.h - g.loupeBottom)).toBeLessThanOrEqual(16);
    expect(g.loupeW).toBeGreaterThan(g.w * 0.3);
    expect(g.loupeW).toBeLessThan(g.w * 0.6);

    // The magnifier is fixed: dragging, clicking and arrow keys on the photo change nothing.
    const loupe = page.getByTestId('photo-loupe');
    const style = () => loupe.evaluate((el) => (el as HTMLElement).getAttribute('style'));
    const before = await style();
    await page.mouse.move(g.left + g.w * 0.1, g.top + g.h * 0.1);
    await page.mouse.down();
    await page.mouse.move(g.left + g.w * 0.9, g.top + g.h * 0.2, { steps: 5 });
    await page.mouse.up();
    await page.mouse.click(g.left + g.w * 0.3, g.top + g.h * 0.7);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    expect(await style()).toBe(before);
    await expect(page.getByTestId('photo-focus-layer')).toHaveCount(0);
    await expect(page.getByTestId('loupe-focus')).toHaveCount(0);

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
      actorName: 'Flow Driver',
    });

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

// No scrolling and the thumb stays put (SPEC 24.6). The photo gets at least about a third of the
// viewport height: the text is compact, the photo is not.
const VIEWPORTS: { name: string; size: { width: number; height: number } | null; minPhoto: number }[] = [
  { name: '360x640', size: { width: 360, height: 640 }, minPhoto: 220 },
  { name: '390x844', size: { width: 390, height: 844 }, minPhoto: 300 },
  { name: 'Pixel 7 (412x915)', size: null, minPhoto: 300 },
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
      bottoms.Send = await primaryBottom(page, /Send CMR/);
      expect(await smallTargets(page)).toEqual([]);
      await tickSignature(page);
      await sendButton(page).click();

      await expect(page.getByTestId('receipt-number')).toBeVisible({ timeout: 15_000 });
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
