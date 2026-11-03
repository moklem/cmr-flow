import { expect, test } from '@playwright/test';
import { rejectAsClerk } from './helpers/office-actions';
import { addPhoto, captureToken, reachPages, sendAndGetReceipt, waitForRecord } from './helpers';

// FR-X-06: the driver sees the office's reason on the status page and can scan again with the
// same capture link and moment.
test.describe('driver status page', () => {
  test('in review, then rejected with the reason and a Scan again button that reopens the capture link', async ({
    page,
    request,
  }) => {
    await reachPages(page);
    await addPhoto(page, 'reject-me.jpg');
    const publicId = await sendAndGetReceipt(page);
    // Rejecting is a clerk action on a finished extraction.
    const row = await waitForRecord(publicId, { reviewStatus: 'NEEDS_REVIEW' });

    // The Check status link on the done screen opens the status page: still in review.
    await page.getByRole('link', { name: 'Check status' }).click();
    await expect(page).toHaveURL(new RegExp(`/status/${row.statusToken}$`));
    const card = page.getByTestId('status-card');
    await expect(card).toHaveAttribute('data-status', 'info');
    await expect(page.getByRole('heading', { name: 'In review' })).toBeVisible();
    await expect(page.getByText('Your CMR is being checked by the office. You do not need to do anything.')).toBeVisible();
    await expect(page.getByTestId('status-receipt')).toHaveText(publicId);
    // No order data on this page.
    await expect(page.getByText('DSV-RD-2026')).toHaveCount(0);

    await rejectAsClerk(request, row.id, 'Page 2 missing');

    await page.goto(`/status/${row.statusToken}`);
    await expect(page.getByRole('heading', { name: 'This CMR was rejected' })).toBeVisible();
    await expect(page.getByText('Reason: Page 2 missing. Please photograph the CMR again.')).toBeVisible();
    await page.getByRole('link', { name: 'Scan again' }).click();
    await expect(page).toHaveURL(new RegExp(`/s/${captureToken()}\\?moment=delivery_pod$`));
    // Back in the capture flow for the same moment: the finished capture does not come back as a screen.
    await expect(page.getByRole('heading', { name: 'What are you photographing?' })).toBeVisible();
  });

  test('an unknown status link says so', async ({ page }) => {
    await page.goto('/status/not-a-real-token');
    await expect(page.getByText('This link no longer works. Ask the office for a new QR code.')).toBeVisible();
  });
});
