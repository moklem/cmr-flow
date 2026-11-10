import { expect, test, type Page } from '@playwright/test';
import { createRecordInReview } from './helpers/force-review';
import { E2E_CLERK } from './office-users';

// FR-O-06, D-17, D-18, D-07. The office is a desktop surface (min viewport 1024 x 768); the
// Pixel 7 project only supplies the browser engine.
test.use({ viewport: { width: 1280, height: 800 } });

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(E2E_CLERK.username);
  await page.getByLabel('Password', { exact: true }).fill(E2E_CLERK.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/inbox$/, { timeout: 20_000 });
}

test.describe('inbox KPI strip', () => {
  test('shows the KPIs, refreshes by itself and links flag chips to the filtered inbox', async ({ page, request }) => {
    await login(page);

    // Fake timers before the inbox loads, so the 30 s refresh can be fast-forwarded.
    await page.clock.install();
    await page.goto('/inbox');

    await expect(page.getByTestId('kpi-records-today')).toBeVisible();
    const median = page.getByTestId('kpi-median');
    await expect(median).toBeVisible();
    // Fresh state shows the calm text, otherwise a number of minutes after an approval today.
    await expect(median).toHaveText(/No approvals yet today|^\d+(\.\d)? min$/);
    const before = Number(await page.getByTestId('kpi-records-today').innerText());

    // A new capture lands while the page is open (rejected-free review item with warn flags).
    const rec = await createRecordInReview(request, 'pod-reservations-100008');
    await expect(page.getByRole('link', { name: rec.publicId })).toHaveCount(0);

    // No manual reload: the auto refresh pulls the new row and the new KPI in.
    await page.clock.fastForward(31_000);
    await expect(page.getByRole('link', { name: rec.publicId })).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => Number(await page.getByTestId('kpi-records-today').innerText())).toBeGreaterThan(before);

    // The row carries a route chip column. Since plan 02-09 a matched record gets its route check in a
    // background job, so the chip is either still "Not checked" or already shows the stored verdict.
    const row = page.getByTestId('inbox-row').filter({ has: page.getByRole('link', { name: rec.publicId }) });
    await expect(row.getByTestId('route-chip')).toHaveText(/^(Not checked|Digital OK|Print recommended|Print required)$/);

    // A flag chip filters the inbox by that flag.
    const chip = page.getByTestId('kpi-flag-chip').first();
    await expect(chip).toBeVisible();
    await chip.click();
    await expect(page).toHaveURL(/flag=[A-Z_]+/);
    await expect(page.getByRole('heading', { name: 'Records' })).toBeVisible();
  });
});
