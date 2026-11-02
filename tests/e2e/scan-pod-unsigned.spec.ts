import { expect, test } from '@playwright/test';
import { addPhoto, fixtureImage, recordByPublicId, reachPages, withDb } from './helpers';

// SPEC section 20, scenario 2: no receiver signature or stamp in box 24. The blocking POD hint
// shows; the choice goes into the record as data and never approves it.
test.describe('scan POD: unsigned box 24', () => {
  test('POD hint with three choices; Not signed ends in NEEDS_REVIEW with POD_INCOMPLETE', async ({ page }) => {
    await reachPages(page);
    await addPhoto(page, 'pod-unsigned-100004.jpg', fixtureImage('pod-unsigned-100004'));
    await page.getByRole('button', { name: /Send CMR/ }).click();

    const heading = page.getByRole('heading', {
      name: "Receiver signature not found in box 24. Is the receiver's signature on this page?",
    });
    await expect(heading).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('The office will see that the receiver did not sign.')).toBeVisible();
    // Exactly three ways out, and no confirm button behind it.
    await expect(page.getByRole('button', { name: 'Retake photo' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'It is there' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Not signed' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm and send' })).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Choose one' }).getByRole('button')).toHaveCount(3);

    await page.getByRole('button', { name: 'Not signed' }).click();
    const receipt = page.getByTestId('receipt-number');
    await expect(receipt).toBeVisible({ timeout: 30_000 });
    const row = await recordByPublicId((await receipt.textContent())!.trim());
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(row.flagCodes).toContain('POD_INCOMPLETE');
    expect(row.flagCodes).not.toContain('POD_SIGNATURE_DISPUTED');

    const confirmed = await withDb(async (db) => {
      const res = await db.query<{ payload: { podAssertion: string | null; box24Acknowledged: boolean } }>(
        `SELECT payload FROM "AuditEvent" WHERE "cmrId" = $1 AND type = 'confirmed'`,
        [row.id],
      );
      return res.rows[0]!.payload;
    });
    expect(confirmed.podAssertion).toBe('not_signed');
    expect(confirmed.box24Acknowledged).toBe(false);
  });

  test('It is there goes back to the confirm screen with the acknowledgement ticked and ends as POD_SIGNATURE_DISPUTED', async ({
    page,
  }) => {
    await reachPages(page);
    // Distinct bytes so the second upload of this scenario is not the same photo as the first.
    await addPhoto(page, 'pod-unsigned-100004.jpg', Buffer.concat([fixtureImage('pod-unsigned-100004'), Buffer.from('x')]));
    await page.getByRole('button', { name: /Send CMR/ }).click();
    await expect(page.getByRole('button', { name: 'It is there' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'It is there' }).click();

    await expect(page.getByRole('heading', { name: 'Check these details' })).toBeVisible();
    const ack = page.getByRole('checkbox', { name: /Box 24 on this page shows the receiver/ });
    await expect(ack).toBeChecked();
    await page.getByRole('button', { name: 'Confirm and send' }).click();

    const receipt = page.getByTestId('receipt-number');
    await expect(receipt).toBeVisible({ timeout: 30_000 });
    const row = await recordByPublicId((await receipt.textContent())!.trim());
    // The claim is recorded and flagged; it is never evidence, so it never approves.
    expect(row.flagCodes).toContain('POD_SIGNATURE_DISPUTED');
    expect(row.flagCodes).not.toContain('POD_INCOMPLETE');
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
  });
});
