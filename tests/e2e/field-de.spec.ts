import { expect, test } from '@playwright/test';
import { addPhoto, captureToken, recordByPublicId } from './helpers';

// The whole post-send flow in German (EN and DE are complete in Phase 1). The copy is machine-assisted
// and not reviewed by a native speaker; this spec only proves that every screen has German strings.
test.describe('field flow in German', () => {
  test('processing, confirm, done and the status page', async ({ page }) => {
    await page.goto('/s/' + captureToken());
    await page.getByRole('radio', { name: 'Deutsch' }).click();
    await page.getByLabel('Ihr Name').fill('Deutscher Fahrer');
    await page.getByRole('button', { name: 'Weiter' }).click();
    await page.getByRole('button', { name: 'Weiter' }).click();
    await addPhoto(page, 'de-flow.jpg');
    await page.getByRole('button', { name: /CMR senden/ }).click();

    await expect(page.getByRole('heading', { name: 'Angaben prüfen' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Gelbe Zeilen sind möglicherweise falsch.')).toBeVisible();
    const confirm = page.getByRole('button', { name: 'Bestätigen und senden' });
    await expect(confirm).toBeDisabled();
    await expect(page.getByText('Setzen Sie oben den Haken, um fortzufahren.')).toBeVisible();
    // Field labels come from the shared `fields` namespace (also used by the back office).
    await expect(page.getByTestId('confirm-row').filter({ hasText: 'Auftragsnummer' })).toBeVisible();
    await page.getByRole('checkbox', { name: /Feld 24 auf dieser Seite/ }).check();
    await confirm.click();

    await expect(page.getByRole('heading', { name: 'Gesendet. Danke.' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Ihre Belegnummer')).toBeVisible();
    await expect(page.getByRole('link', { name: /Scannen, um diesen Datensatz zu prüfen/ })).toBeVisible();
    const publicId = (await page.getByTestId('receipt-number').textContent())!.trim();
    const row = await recordByPublicId(publicId);

    await page.getByRole('link', { name: 'Status prüfen' }).click();
    await expect(page).toHaveURL(new RegExp(`/status/${row.statusToken}$`));
    await expect(page.getByRole('heading', { name: 'In Prüfung' })).toBeVisible();
    await expect(page.getByText('Ihr CMR wird vom Büro geprüft. Sie müssen nichts tun.')).toBeVisible();
  });
});
