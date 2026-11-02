import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { confirmDelivery, recordByPublicId } from './helpers';

// Walking skeleton happy path (photo in, verified receipt out).
// RED until plan 01-03 builds the field pages; later plans keep this test while the UI grows,
// so selectors use roles and accessible names.
test.describe('walking skeleton', () => {
  test('driver sends a photo, gets a receipt and the verify page passes', async ({ page }) => {
    // Read inside the test: the state file is written by globalSetup.
    const { captureToken } = JSON.parse(
      readFileSync(path.resolve('tests/e2e/.state.json'), 'utf8'),
    ) as { captureToken: string };
    await page.goto('/s/' + captureToken);

    // First visit: language is preselected from the browser, the name is typed once.
    await page.getByLabel('Your name').fill('Test Driver');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Next' }).click();

    await page
      .locator('input[type=file]')
      .setInputFiles(path.resolve('fixtures/cmr-images/skeleton-sample.jpg'));

    await page.getByRole('button', { name: /Send CMR/ }).click();

    // The upload is acknowledged first; the receipt only comes after the person confirmed.
    await expect(page.getByText('Photos received')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/CMR-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}/)).toHaveCount(0);
    const publicId = await confirmDelivery(page);
    expect(publicId).toMatch(/^CMR-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect((await recordByPublicId(publicId)).currentVersion).toBe(2);

    await page.getByRole('link', { name: /Check this record|Scan to check/ }).click();

    await expect(
      page.getByText('Integrity check passed: this record has not changed since it was received'),
    ).toBeVisible();
    await expect(page.getByText('Verified digital copy').first()).toBeVisible();
  });
});
