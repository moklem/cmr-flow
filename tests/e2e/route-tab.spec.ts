import { expect, test, type Page } from '@playwright/test';
import { createRecordInReview, type ReviewRecord } from './helpers/force-review';
import { E2E_CLERK } from './office-users';

// FR-R-04 (override UI) and FR-R-06 (route check tab). The office is a desktop surface; the Pixel 7
// project only supplies the browser engine. The app server runs without an ORS key (playwright.config),
// so route checks use the recorded fixtures in fixtures/routes. A check runs asynchronously in the route
// queue job after a link, so every read of the tab polls with a reload.
test.use({ viewport: { width: 1280, height: 800 } });

const ORIGIN = 'http://localhost:3100';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(E2E_CLERK.username);
  await page.getByLabel('Password', { exact: true }).fill(E2E_CLERK.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/inbox$/, { timeout: 20_000 });
}

/** Links a record to a seeded order through the real office API (page.request shares the login cookie). */
async function linkOrder(page: Page, rec: ReviewRecord, dsvOrderId: string) {
  const search = await page.request.get(`/api/internal/office/orders?q=${dsvOrderId.slice(-6)}`);
  expect(search.status()).toBe(200);
  const hits = (await search.json()) as { id: string; dsvOrderId: string }[];
  const hit = hits.find((h) => h.dsvOrderId === dsvOrderId);
  expect(hit, `order ${dsvOrderId} should be found`).toBeTruthy();
  const res = await page.request.post(`/api/internal/office/cmrs/${rec.id}/order`, {
    data: { orderId: hit!.id },
    headers: { origin: ORIGIN },
  });
  expect(res.status()).toBe(200);
}

async function openRecord(page: Page, rec: ReviewRecord) {
  await page.goto(`/cmr/${rec.id}`);
  await page.getByRole('tab', { name: /^(Route check|Routenprüfung)$/ }).click();
}

/** Reloads until the stored check shows the wanted verdict (the job runs in the background). */
async function expectVerdictEventually(page: Page, rec: ReviewRecord, verdict: string) {
  await expect
    .poll(
      async () => {
        await openRecord(page, rec);
        return page
          .getByTestId('route-verdict')
          .getAttribute('data-verdict', { timeout: 1_500 })
          .catch(() => null);
      },
      { timeout: 45_000, intervals: [1_000, 2_000, 3_000], message: `route verdict should become ${verdict}` },
    )
    .toBe(verdict);
}

test.describe('route check tab', () => {
  test('shows verdict, reasons and advisory text, and a clerk can override and reset the transit list', async ({
    page,
    request,
  }) => {
    test.setTimeout(240_000);
    const recA = await createRecordInReview(request, 'pod-reservations-100008');
    const recB = await createRecordInReview(request, 'pod-clean-100002');
    await login(page);
    await linkOrder(page, recA, 'DSV-RD-2026-100001');
    await linkOrder(page, recB, 'DSV-RD-2026-100002');

    // Record A: Antwerp to Nuremberg, Belgium is not a party on the transport date.
    await expectVerdictEventually(page, recA, 'PRINT_REQUIRED');
    await expect(page.getByTestId('route-verdict')).toContainText('A paper CMR is needed');
    const advisory = page.getByTestId('route-advisory');
    await expect(advisory).toContainText('Advisory, not legal advice');
    await expect(advisory).toContainText(/Rules data checked on .*\d{4}/);
    await expect(page.locator('[data-testid="route-reason"][data-rule="R1"]').first()).toBeVisible();
    await expect(page.getByTestId('route-input-source')).toHaveAttribute('data-source', 'order');
    await expect(page.locator('[data-testid="route-reason"][data-rule="R1"] a[rel="noopener noreferrer"]').first()).toHaveAttribute(
      'target',
      '_blank',
    );
    await expect(page.locator('[data-testid="route-country"][data-role="start"]')).toHaveAttribute('data-iso2', 'BE');

    // Record B: Hamburg to Poznan is fine digitally.
    await expectVerdictEventually(page, recB, 'DIGITAL_OK');
    await expect(page.getByTestId('route-verdict')).toContainText('Digital CMR alone looks possible');
    await expect(page.getByTestId('route-override-active')).toHaveCount(0);

    // An unknown country is refused in the browser and nothing is written.
    await page.getByLabel('Country code (2 letters)').fill('ZZ');
    await page.getByRole('button', { name: 'Add country' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Enter a known 2-letter country code.' })).toBeVisible();
    await expect(page.getByTestId('route-override-chip')).toHaveCount(0);
    await expect(page.getByTestId('route-override-save')).toBeDisabled();

    // Add Bosnia with a reason: not a party, so printing is required.
    await page.getByLabel('Country code (2 letters)').fill('ba');
    await page.getByRole('button', { name: 'Add country' }).click();
    await expect(page.getByTestId('route-override-chip')).toHaveAttribute('data-iso2', 'BA');
    await expect(page.getByTestId('route-override-save')).toBeDisabled();
    await page.getByLabel('Reason for the change').fill('Driver reports detour');
    await page.getByTestId('route-override-save').click();

    await expect(page.getByTestId('route-verdict')).toHaveAttribute('data-verdict', 'PRINT_REQUIRED', { timeout: 30_000 });
    await expect(page.locator('[data-testid="route-country"][data-role="transit"][data-iso2="BA"]')).toBeVisible();
    const active = page.getByTestId('route-override-active');
    await expect(active).toBeVisible();
    await expect(active).toContainText(E2E_CLERK.username);
    await expect(active).toContainText('Driver reports detour');

    // The override survives a reload and a re-run.
    await expectVerdictEventually(page, recB, 'PRINT_REQUIRED');
    await expect(page.getByTestId('route-override-active')).toBeVisible();
    await page.getByTestId('route-rerun').click();
    await expect(page.getByTestId('route-rerun')).toHaveText('Re-run check', { timeout: 30_000 });
    await expectVerdictEventually(page, recB, 'PRINT_REQUIRED');
    await expect(page.getByTestId('route-override-active')).toContainText('Driver reports detour');

    // Reset to computed returns to the order-based verdict.
    await page.getByTestId('route-override-reset').click();
    await expect(page.getByTestId('route-verdict')).toHaveAttribute('data-verdict', 'DIGITAL_OK', { timeout: 30_000 });
    await expect(page.getByTestId('route-override-active')).toHaveCount(0);
    await expect(page.locator('[data-testid="route-country"][data-iso2="BA"]')).toHaveCount(0);

    // The audit trail lists the route events and the chain stays valid.
    await page.getByRole('tab', { name: 'Audit trail' }).click();
    await expect(page.getByTestId('chain-status')).toHaveAttribute('data-chain', 'valid');
    await expect(page.getByTestId('audit-row').filter({ hasText: 'Transit countries overridden' }).first()).toBeVisible();
    await expect(page.getByTestId('audit-row').filter({ hasText: 'Route checked' }).first()).toBeVisible();

    // The inbox shows the verdict chips of both records.
    await page.goto('/inbox?status=ALL');
    const rowA = page.getByTestId('inbox-row').filter({ has: page.getByRole('link', { name: recA.publicId }) });
    const rowB = page.getByTestId('inbox-row').filter({ has: page.getByRole('link', { name: recB.publicId }) });
    await expect(rowA.getByTestId('route-chip')).toHaveText('Print required');
    await expect(rowB.getByTestId('route-chip')).toHaveText('Digital OK');

    // German: the advisory sentence and tab name follow the viewer's language.
    await page.context().addCookies([{ name: 'NEXT_LOCALE', value: 'de', url: ORIGIN }]);
    await page.goto(`/cmr/${recA.id}`);
    await page.getByRole('tab', { name: 'Routenprüfung' }).click();
    await expect(page.getByTestId('route-advisory')).toContainText('Unverbindliche Einschätzung, keine Rechtsberatung');
    await expect(page.getByTestId('route-verdict')).toContainText('Ein Papier-CMR ist nötig');
    await page.context().addCookies([{ name: 'NEXT_LOCALE', value: 'en', url: ORIGIN }]);

    // Leave the shared database clean: a non-rejected clean POD of order 100002 would make the next
    // one (office-review, scan-pod-clean) a DUPLICATE_SUSPECTED (FR-X-04). Rejected records are no duplicates.
    for (const rec of [recA, recB]) {
      const res = await page.request.post(`/api/internal/office/cmrs/${rec.id}/reject`, {
        data: { reason: 'e2e cleanup after the route tab check' },
        headers: { origin: ORIGIN },
      });
      expect(res.status()).toBe(200);
    }
  });
});
