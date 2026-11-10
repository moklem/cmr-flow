import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { SAMPLE, expectNoVerticalScroll, sendAndGetReceipt, smallTargets, waitForRecord, withDb } from './helpers';
import { E2E_CLERK } from './office-users';

// SPEC 24.12: the individual arrival QR code. The driver opens /a/<token> (what the QR code points
// at), sees where to go, taps one button and lands in the camera; the order is already linked.

// Seed order that no other spec uses, so the link is visible without side effects.
const ORDER = 'DSV-RD-2026-100007';

async function insertArrival(opts: { gate?: string | null; revoked?: boolean; terminal?: string } = {}): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await withDb((db) =>
    db.query(
      `INSERT INTO "Arrival" (token, "dsvOrderId", terminal, gate, "createdBy", "revokedAt")
       VALUES ($1, $2, $3, $4, 'e2e', $5)`,
      [token, ORDER, opts.terminal ?? 'Terminal Nord E2E', opts.gate === undefined ? '14' : opts.gate, opts.revoked ? new Date() : null],
    ),
  );
  return token;
}

test.describe('driver page of an arrival', () => {
  test('shows the terminal on top and one big button; the tap opens the camera and the order is linked', async ({ page }) => {
    const token = await insertArrival();
    await page.goto(`/a/${token}?mock=pod-noref-unmatched`);

    // Where to go, prominently: terminal, gate, order. No workflow to choose.
    await expect(page.getByTestId('arrival-terminal')).toHaveText('Terminal Nord E2E');
    await expect(page.getByTestId('arrival-gate')).toHaveText('Gate 14');
    await expect(page.getByText(`Order ${ORDER}`)).toBeVisible();
    await expect(page.getByRole('radio')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'What are you photographing?' })).toHaveCount(0);

    // One big button at the bottom, no scrolling, nothing under 48 px.
    const button = page.getByRole('button', { name: 'Take a picture' });
    const box = await button.boundingBox();
    const viewport = page.viewportSize()!;
    expect(box!.height).toBeGreaterThanOrEqual(56);
    expect(box!.y + box!.height).toBeGreaterThan(viewport.height * 0.85);
    const title = await page.getByTestId('arrival-terminal').boundingBox();
    expect(title!.y).toBeLessThan(box!.y);
    await expectNoVerticalScroll(page, 'arrival screen');
    expect(await smallTargets(page)).toEqual([]);

    // The tap itself opens the camera (the file chooser), no second tap.
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
    await chooser.setFiles({ name: 'cmr-signed.jpg', mimeType: 'image/jpeg', buffer: SAMPLE });

    // First visit on this phone: the name once, then straight to the photo check (no moment step).
    await page.getByLabel('Your name').fill('Arrival Driver');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'What are you photographing?' })).toHaveCount(0);
    await expect(page.getByTestId('breadcrumbs')).not.toContainText('Type');
    await expect(page.getByTestId('photo-check')).toBeVisible({ timeout: 15_000 });

    const receipt = await sendAndGetReceipt(page);
    const rec = await waitForRecord(receipt);
    expect(rec.reviewStatus).toBe('NEEDS_REVIEW');

    // The record came through the arrival and the order is linked without anyone typing it.
    const row = await withDb(async (db) => {
      const res = await db.query<{
        arrivalToken: string | null;
        captureLinkToken: string | null;
        captureMoment: string;
        dsvOrderId: string | null;
        matchStatus: string;
        meta: { arrival?: { terminal: string; gate: string | null } };
      }>(
        `SELECT r."arrivalToken", r."captureLinkToken", r."captureMoment", o."dsvOrderId", r."matchStatus", r.meta
         FROM "CmrRecord" r LEFT JOIN "Order" o ON o.id = r."orderId" WHERE r."publicId" = $1`,
        [receipt],
      );
      return res.rows[0]!;
    });
    expect(row.arrivalToken).toBe(token);
    expect(row.captureLinkToken).toBeNull();
    expect(row.captureMoment).toBe('DELIVERY_POD');
    expect(row.dsvOrderId).toBe(ORDER);
    expect(row.matchStatus).toBe('MATCHED');
    expect(row.meta.arrival).toEqual({ dsvOrderId: ORDER, terminal: 'Terminal Nord E2E', gate: '14' });
  });

  test('works without a gate and in German', async ({ page }) => {
    const token = await insertArrival({ gate: null, terminal: 'Umschlag Süd' });
    await page.context().addCookies([{ name: 'NEXT_LOCALE', value: 'de', domain: 'localhost', path: '/' }]);
    await page.goto(`/a/${token}`);
    await expect(page.getByTestId('arrival-terminal')).toHaveText('Umschlag Süd');
    await expect(page.getByText('Fahren Sie zu')).toBeVisible();
    await expect(page.getByTestId('arrival-gate')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Foto aufnehmen' })).toBeVisible();
    await expect(page.getByText(`Auftrag ${ORDER}`)).toBeVisible();
  });

  test('an unknown or revoked code shows a friendly message, not an error page', async ({ page }) => {
    await page.goto(`/a/${randomBytes(32).toString('base64url')}`);
    await expect(page.getByTestId('arrival-invalid')).toContainText('This QR code no longer works');
    await expect(page.getByRole('button', { name: 'Take a picture' })).toHaveCount(0);

    const revoked = await insertArrival({ revoked: true });
    await page.goto(`/a/${revoked}`);
    await expect(page.getByTestId('arrival-invalid')).toBeVisible();
  });
});

async function login(page: Page, user: { username: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(user.username);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/inbox$/);
}

test.describe('office: individual QR code per truck visit', () => {
  // The office is a desktop surface (min viewport 1024 x 768).
  test.use({ viewport: { width: 1280, height: 800 } });

  test('a clerk creates a code, prints its sheet, the driver page works and a revoke kills it', async ({ page }) => {
    await login(page, E2E_CLERK);
    await page.getByRole('link', { name: 'Arrivals' }).click();
    await expect(page).toHaveURL(/\/arrivals$/);
    await expect(page.getByRole('link', { name: 'Arrivals' })).toHaveAttribute('aria-current', 'page');

    await page.getByLabel('Order number').fill(ORDER);
    await page.getByLabel('Terminal').fill('Terminal Office E2E');
    await page.getByLabel('Gate (optional)').fill('7');
    await page.getByRole('button', { name: 'Create QR code' }).click();

    // The sheet opens: terminal and gate in big type, one QR code, the scan line in four languages.
    await expect(page).toHaveURL(/\/arrivals\/[^/]+\/print$/);
    const token = page.url().split('/').at(-2)!;
    const sheet = page.getByTestId('arrival-sheet');
    await expect(sheet.getByTestId('sheet-terminal')).toHaveText('Terminal Office E2E');
    await expect(sheet.getByTestId('sheet-gate')).toHaveText('Gate 7');
    await expect(sheet.getByTestId('sheet-order')).toHaveText(ORDER);
    await expect(sheet.locator('svg')).toHaveCount(1);
    await expect(sheet).toContainText('Scan the code with your phone camera.');
    await expect(sheet).toContainText('Scannen Sie den Code mit der Handykamera.');
    await expect(page.getByRole('button', { name: 'Print sheet' })).toBeVisible();
    await expect(page.getByTestId('order-unknown')).toHaveCount(0);
    const qr = await sheet.getByTestId('sheet-qr').boundingBox();
    expect(qr?.width ?? 0).toBeGreaterThan(400);

    // What the QR code points at works.
    await page.goto(`/a/${token}`);
    await expect(page.getByTestId('arrival-terminal')).toHaveText('Terminal Office E2E');

    // The list shows it, a clerk can revoke it (two steps), and the driver page then says so.
    await page.goto('/arrivals');
    const row = page.getByTestId('arrival-row').filter({ hasText: 'Terminal Office E2E' });
    await expect(row).toHaveAttribute('data-state', 'active');
    await row.getByRole('button', { name: `Revoke the QR code for order ${ORDER}` }).click();
    await row.getByRole('button', { name: 'Yes, revoke' }).click();
    await expect(row).toHaveAttribute('data-state', 'revoked');
    await page.goto(`/a/${token}`);
    await expect(page.getByTestId('arrival-invalid')).toBeVisible();
  });

  test('an order number that does not exist yet still gives a code and a clear note', async ({ page }) => {
    await login(page, E2E_CLERK);
    await page.goto('/arrivals');
    await page.getByLabel('Order number').fill('GATE-ONLY-12345');
    await page.getByLabel('Terminal').fill('Terminal Unknown Order');
    await page.getByRole('button', { name: 'Create QR code' }).click();
    await expect(page).toHaveURL(/\/arrivals\/[^/]+\/print$/);
    await expect(page.getByTestId('order-unknown')).toBeVisible();
    await expect(page.getByTestId('arrival-sheet')).toBeVisible();
  });
});
