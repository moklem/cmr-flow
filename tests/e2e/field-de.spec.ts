import { expect, test } from '@playwright/test';
import { addPhoto, captureToken, recordByPublicId, tickAttestation } from './helpers';

// The post-send flow in German (EN and DE are complete in Phase 1): the done screen right after Send
// and the status page. There is no processing or confirm screen any more (SPEC 24.4). The copy is
// machine-assisted and not reviewed by a native speaker; this spec only proves that every screen
// has German strings.
test.describe('field flow in German', () => {
  test('done screen and the status page', async ({ page }) => {
    await page.goto('/s/' + captureToken());
    await page.getByRole('radio', { name: 'Deutsch' }).click();
    await page.getByLabel('Ihr Name').fill('Deutscher Fahrer');
    await page.getByRole('button', { name: 'Weiter' }).click();
    await page.getByRole('button', { name: 'Weiter' }).click();
    await addPhoto(page, 'de-flow.jpg');

    // The driver's confirmation in German: heading, label with box 24, explanation and the hint.
    await expect(page.getByRole('heading', { name: 'Vor dem Senden' })).toBeVisible();
    await expect(page.getByTestId('attest-checkbox')).toBeVisible();
    await expect(page.locator('label').filter({ hasText: 'Feld 24' })).toBeVisible();
    await expect(page.getByText('Das Büro liest das Dokument und prüft den Inhalt.')).toBeVisible();
    const send = page.getByRole('button', { name: /CMR senden/ });
    await expect(send).toBeDisabled();
    await expect(page.getByTestId('send-hint')).toHaveText('Zum Senden das Kästchen anhaken');
    await tickAttestation(page);
    await send.click();

    // The receipt appears right after Send: no waiting screen and no confirm screen.
    await expect(page.getByRole('heading', { name: 'Gesendet. Danke.' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Angaben prüfen')).toHaveCount(0);
    await expect(page.getByText('Ihre Belegnummer')).toBeVisible();
    await expect(page.getByText('Das Büro prüft das Dokument.')).toBeVisible();
    await expect(page.getByRole('link', { name: /Scannen, um diesen Datensatz zu prüfen/ })).toBeVisible();
    const publicId = (await page.getByTestId('receipt-number').textContent())!.trim();
    const row = await recordByPublicId(publicId);

    await page.getByRole('link', { name: 'Status prüfen' }).click();
    await expect(page).toHaveURL(new RegExp(`/status/${row.statusToken}$`));
    await expect(page.getByRole('heading', { name: 'In Prüfung' })).toBeVisible();
    await expect(page.getByText('Ihr CMR wird vom Büro geprüft. Sie müssen nichts tun.')).toBeVisible();
  });
});
