import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { createRecordInReview } from './helpers/force-review';
import { E2E_CLERK } from './office-users';

// SPEC section 20 scenario 5 "edit then verify": upload through the capture API, let the real
// pipeline read it, correct a field in the back office and check that the public verify page still
// reports an intact record. The office is a desktop surface.
test.use({ viewport: { width: 1280, height: 800 } });

const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_e2e';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(E2E_CLERK.username);
  await page.getByLabel('Password', { exact: true }).fill(E2E_CLERK.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/inbox$/);
}

/** Read-only: the VIEW token is not part of any API response the office uses. */
async function viewTokenOf(cmrId: string): Promise<string> {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    const r = await client.query<{ token: string }>(
      `SELECT token FROM "ShareLink" WHERE "cmrId" = $1 AND scope = 'VIEW' ORDER BY "createdAt" LIMIT 1`,
      [cmrId],
    );
    expect(r.rows[0], 'record has a view link').toBeTruthy();
    return r.rows[0]!.token;
  } finally {
    await client.end();
  }
}

/**
 * Rejected records no longer count as earlier duplicates (FR-X-04). The specs that link a record to
 * a seeded order reject it at the end, so later specs that upload a clean POD for the same order
 * (office-review) do not see a duplicate.
 */
async function rejectToCleanUp(page: Page, cmrId: string) {
  const res = await page.request.post(`/api/internal/office/cmrs/${cmrId}/reject`, {
    data: { reason: 'e2e cleanup' },
    headers: { origin: 'http://localhost:3100' },
  });
  expect(res.ok()).toBe(true);
}

test.describe('office record page: fields, edit, versions, audit', () => {
  test('@scenario5 edit then verify: the correction is a new version and the verify page still passes', async ({ page, request }) => {
    const rec = await createRecordInReview(request, 'pod-reservations-100008');
    const viewToken = await viewTokenOf(rec.id);

    await login(page);
    await page.getByRole('link', { name: rec.publicId }).click();
    await expect(page.getByTestId('record-title')).toHaveText(rec.publicId);

    // The full field grid: grouped by box, with the IRU box number, value and confidence.
    for (const group of ['Parties', 'Places and dates', 'Goods', 'Reservations', 'Signatures and box 24', 'Other']) {
      await expect(page.getByRole('heading', { name: group, exact: true })).toBeVisible();
    }
    const packages = page.locator('[data-testid="field-row"][data-path="goods.packagesTotal"]');
    await expect(packages).toContainText('Packages (total)');
    await expect(packages).toContainText('Box 10-15');
    await expect(packages.getByTestId('field-value')).toHaveText('9');
    await expect(packages).toContainText('%');
    // The order mismatch is visible, and it names the field by its label, not by its path.
    await expect(page.getByText('Differs from order').first()).toBeVisible();
    await page.getByRole('tab', { name: 'Flags' }).click();
    await expect(page.getByText('A value differs from the order: Packages (total).')).toBeVisible();
    await expect(page.getByText('goods.packagesTotal')).toHaveCount(0);
    // The flag shows the field it is about, with the value read and the value on the order.
    const flagged = page.locator('[data-testid="flag-field-row"][data-path="goods.packagesTotal"]');
    await expect(flagged.getByTestId('field-value')).toHaveText('9');
    await expect(page.getByTestId('flag-order-value')).toHaveText('On the order: 10');
    await page.getByRole('tab', { name: 'Fields' }).click();

    // Discard keeps the stored value.
    await page.getByRole('button', { name: 'Edit Packages (total)' }).click();
    await page.getByLabel('New value for Packages (total)').fill('12');
    await page.getByRole('button', { name: 'Discard edit' }).click();
    await expect(packages.getByTestId('field-value')).toHaveText('9');

    // Edit packages to the order value and save.
    await page.getByRole('button', { name: 'Edit Packages (total)' }).click();
    await page.getByLabel('New value for Packages (total)').fill('10');
    await page.getByRole('button', { name: 'Save change' }).click();
    await expect(page.getByTestId('edit-toast')).toHaveText('Saved as version 2');
    await expect(packages.getByTestId('field-value')).toHaveText('10');
    await expect(packages).toContainText('Office');
    await expect(packages).toContainText('100%');

    // The flags were re-derived: the mismatch is gone, the reservations stay.
    await expect(page.getByText('Differs from order')).toHaveCount(0);
    await expect(page.getByText('Delivery reservations').first()).toBeVisible();

    // Versions: the diff shows the old and the new value as text, not only as colour.
    await page.getByRole('tab', { name: 'Versions' }).click();
    await expect(page.getByTestId('version-item')).toHaveCount(2);
    const versions = page.locator('#panel-versions');
    await expect(versions.getByText('was 9')).toBeVisible();
    await expect(versions.getByText('now 10')).toBeVisible();
    await expect(versions.getByText('Edited in back office')).toBeVisible();

    // Audit trail: the chain verifies and the office edit is listed with the clerk's name.
    await page.getByRole('tab', { name: 'Audit trail' }).click();
    await expect(page.getByTestId('chain-status')).toContainText('Chain verified');
    await expect(page.getByTestId('chain-status')).toHaveAttribute('data-chain', 'valid');
    const editRow = page.getByTestId('audit-row').filter({ hasText: 'Edited in back office' });
    await expect(editRow).toHaveCount(1);
    await expect(editRow).toContainText(E2E_CLERK.username);
    await expect(editRow).toContainText('Back office');

    // The public verify page still reports an intact record.
    await page.goto(`/v/${viewToken}`);
    await expect(
      page.getByText('Integrity check passed: this record has not changed since it was received'),
    ).toBeVisible();
    await expect(page.getByText('Edited in back office').first()).toBeVisible();
  });

  test('order panel: link an order found by search, then it is matched and audited', async ({ page, request }) => {
    const rec = await createRecordInReview(request, 'pod-noref-unmatched');

    await login(page);
    await page.goto(`/cmr/${rec.id}`);
    const panel = page.getByTestId('order-panel');
    await expect(panel.getByText('No order linked')).toBeVisible();

    await panel.getByLabel('Order number, consignee or sender').fill('100010');
    await panel.getByRole('button', { name: 'Search', exact: true }).click();
    const results = panel.getByTestId('order-results');
    await expect(results).toContainText('DSV-RD-2026-100010');
    await panel.getByRole('button', { name: 'Link order DSV-RD-2026-100010' }).click();

    await expect(panel.getByTestId('order-message')).toHaveText('Order DSV-RD-2026-100010 linked');
    await expect(panel.getByText('Matched', { exact: true })).toBeVisible();
    await expect(panel.getByTestId('linked-order')).toContainText('DSV-RD-2026-100010');
    await expect(page.getByText('No order found')).toHaveCount(0);

    await page.getByRole('tab', { name: 'Audit trail' }).click();
    await expect(page.getByTestId('chain-status')).toContainText('Chain verified');
    await expect(page.getByTestId('audit-row').filter({ hasText: 'Matched to order' }).last()).toContainText(
      E2E_CLERK.username,
    );
    await rejectToCleanUp(page, rec.id);
  });

  test('order panel: accept a suggestion', async ({ page, request }) => {
    const rec = await createRecordInReview(request, 'pod-noref-suggested');
    await login(page);
    await page.goto(`/cmr/${rec.id}`);
    const panel = page.getByTestId('order-panel');
    await expect(panel.getByText('Suggested', { exact: true })).toBeVisible();
    await panel.getByRole('button', { name: /Accept suggestion DSV-RD-2026-100002/ }).click();
    await expect(panel.getByText('Matched', { exact: true })).toBeVisible();
    await expect(page.getByText('Order to confirm')).toHaveCount(0);
    // A hand-picked order never approves by itself.
    await expect(page.getByTestId('record-title')).toBeVisible();
    await expect(page.locator('header').getByText('Needs review')).toBeVisible();
    await rejectToCleanUp(page, rec.id);
  });

  test('tabs work with the keyboard and an invalid edit shows an error without saving', async ({ page, request }) => {
    const rec = await createRecordInReview(request, 'pod-reservations-100008');
    await login(page);
    await page.goto(`/cmr/${rec.id}`);

    const fieldsTab = page.getByRole('tab', { name: 'Fields' });
    await fieldsTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: /^Flags/ })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('End');
    await expect(page.getByRole('tab', { name: 'Audit trail' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Home');
    await expect(fieldsTab).toHaveAttribute('aria-selected', 'true');

    // A date in the wrong format is refused by the server (422) and nothing is saved.
    const res = await page.request.post(`/api/internal/office/cmrs/${rec.id}/edit`, {
      data: { edits: [{ path: 'consigneeReceipt.date', value: '31.12.2026' }] },
      headers: { origin: 'http://localhost:3100' },
    });
    expect(res.status()).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('INVALID_EDIT');
    await page.getByRole('tab', { name: 'Versions' }).click();
    await expect(page.getByTestId('version-item')).toHaveCount(1);
  });
});
