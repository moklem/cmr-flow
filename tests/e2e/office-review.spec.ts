import { expect, test, type Page } from '@playwright/test';
import { createRecordInReview } from './helpers/force-review';
import { E2E_CLERK } from './office-users';

// The office is a desktop surface (min viewport 1024 x 768); the Pixel 7 project is the phone one.
test.use({ viewport: { width: 1280, height: 800 } });

async function login(page: Page, password: string = E2E_CLERK.password) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(E2E_CLERK.username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
}

test.describe('office review', () => {
  test('protected pages and handlers refuse anonymous requests', async ({ page, request }) => {
    await page.goto('/inbox');
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/cmr/does-not-matter');
    await expect(page).toHaveURL(/\/login$/);

    const anon = await request.post('/api/internal/office/cmrs/x/approve', {
      data: {},
      headers: { origin: 'http://localhost:3100' },
    });
    expect(anon.status()).toBe(401);
    const file = await request.get('/api/internal/office/files/x');
    expect(file.status()).toBe(401);
  });

  test('wrong credentials show the generic error and stay on the login page', async ({ page }) => {
    await login(page, 'definitely-wrong');
    await expect(page.getByRole('alert').filter({ hasText: 'Wrong username' })).toHaveText(
      'Wrong username or password. Check both and try again.',
    );
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('link', { name: 'Records' })).toHaveCount(0);
  });

  test('clerk logs in, rejects one record with a reason and approves another', async ({ page, request }) => {
    const toReject = await createRecordInReview(request, 'pod-unsigned-100004');
    const toApprove = await createRecordInReview(request, 'pod-reservations-100008');

    await login(page);
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(page.getByRole('heading', { name: 'Records' })).toBeVisible();
    await expect(page.getByTestId('signed-in-as')).toContainText(E2E_CLERK.username);

    // Both new records are in the default "Needs review" inbox.
    await expect(page.getByRole('button', { name: 'Needs review' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('link', { name: toReject.publicId })).toBeVisible();
    await expect(page.getByRole('link', { name: toApprove.publicId })).toBeVisible();

    // Open the first one: the page image really loads (authenticated office file route).
    await page.getByRole('link', { name: toReject.publicId }).click();
    await expect(page).toHaveURL(new RegExp(`/cmr/${toReject.id}$`));
    await expect(page.getByTestId('record-title')).toHaveText(toReject.publicId);
    const img = page.getByTestId('page-image');
    await expect(img).toBeVisible();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);

    // View-only controls exist with accessible names.
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(img).toHaveAttribute('data-zoom', '1.5');
    // Rotating changes what "fit" means, so the view goes back to fit.
    await page.getByRole('button', { name: 'Rotate view' }).click();
    await expect(img).toHaveAttribute('style', /rotate\(90deg\)/);
    await expect(img).toHaveAttribute('data-zoom', '1');

    // Reject needs a reason.
    await page.getByRole('button', { name: 'Reject', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Reject this record?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Reason (required, shown to the driver)')).toBeFocused();
    await dialog.getByRole('button', { name: 'Reject record' }).click();
    await expect(dialog.getByText('Enter a reason so the driver knows what to fix.')).toBeVisible();
    await dialog.getByLabel('Reason (required, shown to the driver)').fill('Receiver stamp is missing on page 1');
    await dialog.getByRole('button', { name: 'Reject record' }).click();
    await expect(page.getByTestId('toast')).toHaveText('Record rejected');
    await expect(page.getByTestId('reject-reason')).toHaveText('Receiver stamp is missing on page 1');
    await expect(page.getByRole('button', { name: 'Reject', exact: true })).toBeEnabled();

    // The driver's status endpoint now carries the reason (FR-X-06 data).
    const status = await request.get(`/api/internal/captures/${toReject.statusToken}`);
    expect(status.ok()).toBe(true);
    expect(((await status.json()) as { rejectReason: string | null }).rejectReason).toBe(
      'Receiver stamp is missing on page 1',
    );

    // Back in the inbox the rejected record left the default filter and shows under Rejected.
    await page.getByRole('link', { name: 'Back to records' }).click();
    await expect(page.getByRole('link', { name: toReject.publicId })).toHaveCount(0);
    await page.getByRole('button', { name: 'Rejected' }).click();
    await expect(page).toHaveURL(/status=REJECTED/);
    await expect(page.getByRole('link', { name: toReject.publicId })).toBeVisible();

    // Approve the second record.
    await page.goto(`/cmr/${toApprove.id}`);
    const approve = page.getByRole('button', { name: 'Approve', exact: true });
    await expect(approve).toBeEnabled();
    await approve.click();
    await expect(page.getByTestId('toast')).toHaveText('Record approved');
    await expect(approve).toBeDisabled();

    await page.goto('/inbox?status=APPROVED');
    await expect(page.getByRole('link', { name: toApprove.publicId })).toBeVisible();
    await page.goto('/inbox');
    await expect(page.getByRole('link', { name: toApprove.publicId })).toHaveCount(0);
  });

  test('a clean signed POD waits for a clerk; a record with a blocking flag cannot be approved', async ({ page, request }) => {
    const clean = await createRecordInReview(request, 'pod-clean-100002');
    const unsigned = await createRecordInReview(request, 'pod-unsigned-100004');

    await login(page);
    // Nothing is approved by the system: both are in the default Needs review queue, the clean one
    // with the non-binding hint.
    await expect(page.getByRole('link', { name: unsigned.publicId })).toBeVisible();
    await expect(page.getByRole('link', { name: clean.publicId })).toBeVisible();
    await page.goto(`/inbox?q=${clean.publicId}`);
    await expect(page.getByTestId('inbox-row').getByTestId('no-flags-hint')).toBeVisible();
    await page.goto(`/cmr/${clean.id}`);
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeEnabled();
    await page.getByRole('tab', { name: 'Flags' }).click();
    await expect(page.getByText('No flags.', { exact: false })).toBeVisible();

    // Blocking flag: the button is disabled, the reason is shown and the API refuses too.
    await page.goto(`/cmr/${unsigned.id}`);
    await expect(page.getByText('No receiver signature', { exact: false }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
    await expect(page.getByText('Resolve the red flags before approving.')).toBeVisible();
    const refused = await page.request.post(`/api/internal/office/cmrs/${unsigned.id}/approve`, {
      data: {},
      headers: { origin: 'http://localhost:3100' },
    });
    expect(refused.status()).toBe(422);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('BLOCKING_FLAGS');
    // Rejecting stays possible.
    await expect(page.getByRole('button', { name: 'Reject', exact: true })).toBeEnabled();

    // Leave the shared database clean for scan-pod-clean: the clean record stays in review here (only
    // scan-pod-clean approves a pod-clean-100002 record), so reject it. A rejected record is no
    // duplicate of the next clean POD for the same order and moment.
    const cleanup = await page.request.post(`/api/internal/office/cmrs/${clean.id}/reject`, {
      data: { reason: 'cleanup after the clean-record check' },
      headers: { origin: 'http://localhost:3100' },
    });
    expect(cleanup.status()).toBe(200);
  });

  test('inbox free-text search and Clear filters', async ({ page, request }) => {
    const rec = await createRecordInReview(request, 'pod-reservations-100008');
    await login(page);
    await page.getByLabel('Search', { exact: true }).fill(rec.publicId);
    await page.getByLabel('Search', { exact: true }).press('Enter');
    await expect(page).toHaveURL(/q=/);
    await expect(page.getByTestId('inbox-row')).toHaveCount(1);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page).toHaveURL(/\/inbox$/);
  });

  test('log out ends the session', async ({ page }) => {
    await login(page);
    await expect(page).toHaveURL(/\/inbox$/);
    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/inbox');
    await expect(page).toHaveURL(/\/login$/);
  });
});
