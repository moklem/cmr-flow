import { expect, test, type Page } from '@playwright/test';
import { createRecordInReview } from './helpers/force-review';
import { rejectAsClerk } from './helpers/office-actions';
import { E2E_ADMIN, E2E_CLERK } from './office-users';

// The office is a desktop surface (min viewport 1024 x 768). e2e runs NODE_ENV=production, so the
// localhost exemption of the webhook URL guard is off (a loopback URL must be refused).
test.use({ viewport: { width: 1280, height: 800 } });

async function login(page: Page, user: { username: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(user.username);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/inbox$/);
}

test.describe('integrations admin page (D-10)', () => {
  test('a clerk is redirected away and sees no Integrations item', async ({ page, request }) => {
    await login(page, E2E_CLERK);
    await expect(page.getByRole('link', { name: 'Integrations' })).toHaveCount(0);
    await page.goto('/admin/integrations');
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(page.getByTestId('api-keys')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Integrations' })).toHaveCount(0);

    // the routes refuse a clerk too (the page's request context carries the session cookie)
    const res = await page.request.post('/api/internal/office/api-keys', {
      data: { name: 'clerk key' },
      headers: { origin: 'http://localhost:3100' },
    });
    expect(res.status()).toBe(403);
    // and an anonymous caller
    const anon = await request.post('/api/internal/office/api-keys', {
      data: { name: 'anon key' },
      headers: { origin: 'http://localhost:3100' },
    });
    expect(anon.status()).toBe(401);
  });

  test('an admin manages keys and webhooks and watches the delivery log', async ({ page, request, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await login(page, E2E_ADMIN);
    await page.getByRole('link', { name: 'Integrations' }).click();
    await expect(page).toHaveURL(/\/admin\/integrations$/);
    await expect(page.getByRole('link', { name: 'Integrations' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('api-keys')).toBeVisible();
    await expect(page.getByTestId('webhooks')).toBeVisible();
    await expect(page.getByTestId('delivery-log')).toBeVisible();

    // --- API key: shown once, only the prefix survives a reload -------------------------------
    await page.getByLabel('Key name').fill('e2e key');
    await page.getByRole('button', { name: 'Create API key' }).click();
    const dialog = page.getByTestId('api-keys').getByTestId('secret-dialog');
    await expect(dialog).toBeVisible();
    const key = (await dialog.getByTestId('secret-value').innerText()).trim();
    expect(key).toMatch(/^cmr_[A-Za-z0-9_-]{43}$/);
    await dialog.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Copied' })).toBeVisible();
    await dialog.getByRole('button', { name: 'I have stored it' }).click();
    await expect(dialog).toBeHidden();

    await page.reload();
    await expect(page.getByTestId('secret-value')).toHaveCount(0);
    expect(await page.content()).not.toContain(key);
    const keyRow = page.getByTestId('api-key-row').filter({ hasText: 'e2e key' });
    await expect(keyRow).toBeVisible();
    await expect(keyRow.getByTestId('api-key-prefix')).toHaveText(`${key.slice(0, 8)}...`);
    await expect(keyRow).toContainText('Active');

    const auth = { Authorization: `Bearer ${key}` };
    expect((await request.get('/api/v1/orders/DSV-RD-2026-100001', { headers: auth })).status()).toBe(200);

    await keyRow.getByRole('button', { name: 'Revoke key e2e key' }).click();
    await keyRow.getByRole('button', { name: 'Yes, revoke' }).click();
    await expect(keyRow).toContainText('Revoked');
    await expect(keyRow.getByRole('button', { name: /^Revoke/ })).toHaveCount(0);
    expect((await request.get('/api/v1/orders/DSV-RD-2026-100001', { headers: auth })).status()).toBe(401);

    // --- Webhook: a loopback URL is refused with the reason -----------------------------------
    await page.getByLabel('Endpoint URL').fill('https://127.0.0.1/hook');
    await page.getByLabel('cmr.captured', { exact: true }).check();
    await page.getByRole('button', { name: 'Add webhook' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'This URL was refused' })).toBeVisible();
    await expect(page.getByTestId('webhook-row')).toHaveCount(0);

    // --- Webhook: accepted, secret shown once -------------------------------------------------
    const hookUrl = 'https://hooks.example.invalid/cmr';
    await page.getByLabel('Endpoint URL').fill(hookUrl);
    await page.getByLabel('cmr.captured', { exact: true }).check();
    await page.getByRole('button', { name: 'Add webhook' }).click();
    const hookDialog = page.getByTestId('webhooks').getByTestId('secret-dialog');
    await expect(hookDialog).toBeVisible();
    expect((await hookDialog.getByTestId('secret-value').innerText()).trim()).toMatch(/^whsec_/);
    await hookDialog.getByRole('button', { name: 'I have stored it' }).click();
    await expect(hookDialog).toBeHidden();
    const hookRow = page.getByTestId('webhook-row').filter({ hasText: hookUrl });
    await expect(hookRow).toBeVisible();
    await expect(hookRow).toContainText('cmr.captured');

    // --- Delivery log: a capture fires cmr.captured, the host does not resolve ----------------
    const captured = await createRecordInReview(request, 'pod-clean-100002');
    const deliveryRow = page
      .getByTestId('delivery-row')
      .filter({ hasText: 'cmr.captured' })
      .filter({ hasText: 'hooks.example.invalid/cmr' })
      .first();
    await expect
      .poll(
        async () => {
          await page.reload();
          return (await deliveryRow.count()) > 0 ? await deliveryRow.getAttribute('data-status') : 'none';
        },
        { timeout: 40_000, intervals: [1_000, 2_000, 3_000], message: 'a cmr.captured delivery should appear in the log' },
      )
      .toBe('pending');
    await expect(deliveryRow).toContainText('Pending retry');
    await expect(deliveryRow).toContainText('attempt 1 of 7');
    await deliveryRow.getByText(/^Show attempts/).click();
    const attempt = deliveryRow.getByTestId('delivery-attempt').first();
    await expect(attempt).toBeVisible();
    await expect(attempt.getByTestId('delivery-attempt-error')).not.toHaveText('no error');
    await expect(attempt.getByTestId('delivery-attempt-error')).not.toHaveText('');
    await expect(attempt).toContainText('no response');

    // --- Delete the webhook -------------------------------------------------------------------
    await hookRow.getByRole('button', { name: `Delete webhook ${hookUrl}` }).click();
    await hookRow.getByRole('button', { name: 'Yes, delete' }).click();
    await expect(page.getByTestId('webhook-row').filter({ hasText: hookUrl })).toHaveCount(0);

    // Leave the shared database clean: a non-rejected clean POD of order 100002 would make the next one
    // (office-review, scan-pod-clean) a DUPLICATE_SUSPECTED (FR-X-04). Rejected records are no duplicates.
    await rejectAsClerk(request, captured.id, 'e2e cleanup after the delivery log check');
  });
});
