import { expect, test } from '@playwright/test';
import { addPhoto, fixtureImage, reachPages, sendAndGetReceipt, waitForRecord } from './helpers';
import { E2E_CLERK } from './office-users';

// SPEC section 20, scenario 2 (SPEC 24.4): no receiver signature or stamp in box 24. The phone
// shows no hint after Send (the driver's own confirmation before Send is a claim, not evidence, SPEC 24.5); the server raises the blocking flag POD_INCOMPLETE from the
// document alone, and a clerk cannot approve the record until the flag is resolved.
test.describe('scan POD: unsigned box 24', () => {
  test('@scenario2 receipt at once with no POD hint; NEEDS_REVIEW with POD_INCOMPLETE; approval is refused', async ({ page }) => {
    await reachPages(page);
    await addPhoto(page, 'pod-unsigned-100004.jpg', fixtureImage('pod-unsigned-100004'));
    const publicId = await sendAndGetReceipt(page);

    // No question about box 24 and no choices: the phone has nothing to say about the signature.
    await expect(page.getByRole('button', { name: 'It is there' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Not signed' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /Receiver signature not found/ })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Check these details' })).toHaveCount(0);

    const row = await waitForRecord(publicId, { reviewStatus: 'NEEDS_REVIEW' });
    expect(row.flagCodes).toContain('POD_INCOMPLETE');
    expect(row.flagCodes).not.toContain('POD_SIGNATURE_DISPUTED');
    expect(row.currentVersion).toBe(1);

    // The clerk sees the flag; the Approve button is disabled and the API refuses as well.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/login');
    await page.getByLabel('Username').fill(E2E_CLERK.username);
    await page.getByLabel('Password', { exact: true }).fill(E2E_CLERK.password);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(page).toHaveURL(/\/inbox$/);
    await page.goto(`/cmr/${row.id}`);
    await expect(page.getByText('No receiver signature', { exact: false }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
    await expect(page.getByText('Resolve the red flags before approving.')).toBeVisible();
    const refused = await page.request.post(`/api/internal/office/cmrs/${row.id}/approve`, {
      data: {},
      headers: { origin: 'http://localhost:3100' },
    });
    expect(refused.status()).toBe(422);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('BLOCKING_FLAGS');
    // The driver attested "signed" on the phone; the extraction found nothing, and the clerk is told plainly.
    await expect(page.getByTestId('driver-attestation')).toContainText('Driver confirmed');
    await expect(page.getByTestId('attestation-mismatch')).toContainText(
      'The driver confirmed it is signed, but no receiver signature or stamp was detected',
    );
    // Rejecting stays possible.
    await expect(page.getByRole('button', { name: 'Reject', exact: true })).toBeEnabled();
  });
});
