import { expect, test, type Page } from '@playwright/test';
import { createRecordInReview } from './helpers/force-review';
import { rejectAsClerk } from './helpers/office-actions';
import { E2E_ADMIN, E2E_CLERK } from './office-users';

// The office is a desktop surface (min viewport 1024 x 768).
test.use({ viewport: { width: 1280, height: 800 } });

async function login(page: Page, user: { username: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(user.username);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/inbox$/);
}

test.describe('capture QR codes and the printable sheet', () => {
  test('a clerk sees the list and a one-page four-language sheet but no admin controls', async ({ page }) => {
    await login(page, E2E_CLERK);
    await page.getByRole('link', { name: 'Capture QR codes' }).click();
    await expect(page).toHaveURL(/\/capture-links$/);
    await expect(page.getByRole('link', { name: 'Capture QR codes' })).toHaveAttribute('aria-current', 'page');

    const row = page.getByTestId('capture-link-row').filter({ hasText: 'E2E dock' });
    await expect(row).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create link' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Revoke/ })).toHaveCount(0);
    await expect(page.getByTestId('admin-only-hint')).toBeVisible();

    await row.getByRole('link', { name: 'Open sheet' }).click();
    await expect(page).toHaveURL(/\/capture-links\/[^/]+\/print$/);

    const sheet = page.getByTestId('capture-sheet');
    await expect(sheet.getByTestId('sheet-label')).toHaveText('E2E dock');
    await expect(sheet.locator('svg')).toHaveCount(1);
    // All four languages are visible whatever the viewer's language is.
    await expect(sheet).toContainText('Scan the code with your phone camera.');
    await expect(sheet).toContainText('Scannen Sie den Code mit der Handykamera.');
    await expect(sheet).toContainText('Scan de code met de camera van uw telefoon.');
    await expect(sheet).toContainText('Zeskanuj kod aparatem w telefonie.');
    await expect(page.getByRole('button', { name: 'Print sheet' })).toBeVisible();

    // The QR code is at least 8 px per module on paper: 110 mm is about 416 px at 96 dpi.
    const box = await sheet.getByTestId('sheet-qr').boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(400);

    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('aside')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Print sheet' })).toBeHidden();
    const pdf = await page.pdf({ format: 'A4' });
    const pages = pdf.toString('latin1').match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? [];
    expect(pages).toHaveLength(1);
  });

  test('an admin creates and revokes a link; the revoked link no longer works', async ({ page, request }) => {
    await login(page, E2E_ADMIN);
    await page.goto('/capture-links');

    await page.getByLabel('Location label').fill('E2E revoke test');
    await page.getByRole('button', { name: 'Create link' }).click();
    const url = page.getByTestId('created-url');
    await expect(url).toBeVisible();
    const token = (await url.innerText()).split('/s/')[1];
    expect(token).toBeTruthy();

    const row = page.getByTestId('capture-link-row').filter({ hasText: 'E2E revoke test' });
    await expect(row).toContainText('Active');
    expect((await request.get(`/api/internal/capture-links/${token}`)).status()).toBe(200);

    await row.getByRole('button', { name: /^Revoke/ }).click();
    await row.getByRole('button', { name: 'Yes, revoke' }).click();
    await expect(row).toContainText('Revoked');
    await expect(row.getByRole('button', { name: /^Revoke/ })).toHaveCount(0);

    expect((await request.get(`/api/internal/capture-links/${token}`)).status()).toBe(404);

    // A revoked link shows a notice instead of a QR code.
    await page.goto(`/capture-links/${token}/print`);
    await expect(page.getByText('This link is revoked.')).toBeVisible();
    await expect(page.getByTestId('capture-sheet')).toHaveCount(0);
    await expect(page.getByTestId('sheet-qr')).toHaveCount(0);
  });

  test('a record shows the capture point of its link', async ({ page, request }) => {
    const record = await createRecordInReview(request, 'pod-clean-100002');
    await login(page, E2E_CLERK);
    await page.goto(`/cmr/${record.id}`);
    await expect(page.getByTestId('record-title')).toHaveText(record.publicId);
    const dt = page.getByText('Capture point', { exact: true });
    await expect(dt).toBeVisible();
    await expect(dt.locator('xpath=following-sibling::dd[1]')).toHaveText('E2E dock');
    // A non-rejected clean POD of order 100002 would make later clean PODs DUPLICATE_SUSPECTED (FR-X-04).
    await rejectAsClerk(request, record.id, 'e2e cleanup after the capture point check');
  });
});
