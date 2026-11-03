import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { recordByPublicId, sendAndGetReceipt, waitForRecord } from './helpers';

// Walking skeleton happy path (photo in, verified receipt out). The receipt comes right after
// Send, without waiting for the extraction (SPEC 24.4); selectors use roles and accessible names.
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

    // The receipt and the verify QR appear at once; nothing about the reading is shown.
    const publicId = await sendAndGetReceipt(page);
    expect(publicId).toMatch(/^CMR-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    await expect(page.getByTestId('verify-qr')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Check these details' })).toHaveCount(0);

    // The extraction runs in the background and the record waits for a clerk.
    await waitForRecord(publicId, { reviewStatus: 'NEEDS_REVIEW' });
    expect((await recordByPublicId(publicId)).currentVersion).toBe(1);

    await page.getByRole('link', { name: /Check this record|Scan to check/ }).click();

    await expect(
      page.getByText('Integrity check passed: this record has not changed since it was received'),
    ).toBeVisible();
    await expect(page.getByText('Verified digital copy').first()).toBeVisible();
  });
});
