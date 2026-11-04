import { expect, test, type Page } from '@playwright/test';
import {
  addPhoto,
  captureToken,
  reachPages,
  recordByPublicId,
  sendAndGetReceipt,
  tickAttestation,
  waitForRecord,
  withDb,
} from './helpers';
import { E2E_CLERK } from './office-users';

// SPEC 24.5: after the photo the driver sees the whole photo with a 3x loupe at its bottom right and
// must tick ONE box (readable and complete, and signed) before Send. The tick belongs to the exact
// pages on screen. The claim is recorded in the hash-chained captured event and shown to the clerk.

const checkbox = (page: Page) => page.getByTestId('attestation-panel').getByRole('checkbox');
const sendButton = (page: Page) => page.getByRole('button', { name: /Send CMR/ });

test.describe('driver attestation', () => {
  test('one checkbox gates Send, with a visible hint', async ({ page }) => {
    await reachPages(page);
    await addPhoto(page, 'a.jpg');

    await expect(checkbox(page)).toHaveCount(1);
    await expect(checkbox(page)).not.toBeChecked();
    await expect(sendButton(page)).toBeDisabled();
    await expect(page.getByTestId('send-hint')).toHaveText('Tick the box to send');

    await tickAttestation(page);
    await expect(checkbox(page)).toBeChecked();
    await expect(sendButton(page)).toBeEnabled();
    await expect(page.getByTestId('send-hint')).toHaveCount(0);
  });

  test('the tick resets when the pages change: add, reorder, remove', async ({ page }) => {
    await reachPages(page);
    await addPhoto(page, 'a.jpg');

    await tickAttestation(page);
    await addPhoto(page, 'b.jpg');
    await expect(checkbox(page)).not.toBeChecked();
    await expect(sendButton(page)).toBeDisabled();

    await tickAttestation(page);
    await expect(sendButton(page)).toBeEnabled();
    await page.getByRole('listitem').nth(0).getByRole('button', { name: 'Move down' }).click();
    await expect(checkbox(page)).not.toBeChecked();
    await expect(sendButton(page)).toBeDisabled();

    await tickAttestation(page);
    await expect(sendButton(page)).toBeEnabled();
    await page.getByRole('listitem').nth(0).getByRole('button', { name: 'Remove' }).click();
    await expect(checkbox(page)).not.toBeChecked();
    await expect(sendButton(page)).toBeDisabled();
  });

  test('the loupe sits at the bottom right of the whole photo and follows the focus', async ({ page }) => {
    await reachPages(page);
    await addPhoto(page, 'a.jpg');

    const preview = page.getByTestId('photo-preview');
    const loupe = page.getByTestId('photo-loupe');
    const layer = page.getByTestId('photo-focus-layer');
    await expect(loupe).toBeVisible();
    await preview.scrollIntoViewIfNeeded();

    // Where the whole photo is drawn (object-contain) and where the loupe is, in viewport pixels.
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
    // The whole photo is shown: the rendered photo is as wide as its box allows or as high as the cap.
    expect(g.loupeW).toBeGreaterThan(g.w * 0.3);
    expect(g.loupeW).toBeLessThan(g.w * 0.6);

    const position = () => loupe.evaluate((el) => (el as HTMLElement).style.backgroundPosition);
    const start = await position();

    // Mouse move on the upper-left area of the photo moves the focus there.
    await page.mouse.move(g.left + g.w * 0.1, g.top + g.h * 0.1);
    await expect.poll(position).not.toBe(start);
    const afterMouse = await position();
    await expect(page.getByTestId('loupe-focus')).toBeVisible();

    // Arrow keys on the focusable preview move it again.
    await layer.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(position).not.toBe(afterMouse);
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
    await addPhoto(page, 'pickup.jpg');
    await expect(page.locator('label:has([data-testid="attest-checkbox"])')).toContainText('boxes 22 and 23');
  });
});
