import { expect, test } from '@playwright/test';
import {
  addPhoto,
  captureToken,
  dismissContactSheet,
  expectNoVerticalScroll,
  recordByPublicId,
  tickSignature,
} from './helpers';

// The post-send flow in German (EN and DE are complete in Phase 1): the done screen right after Send
// and the status page. There is no processing or confirm screen any more (SPEC 24.4). The copy is
// machine-assisted and not reviewed by a native speaker; this spec only proves that every screen
// has German strings.
test.describe('field flow in German', () => {
  test('done screen and the status page', async ({ page }) => {
    // The smallest phone and the longest copy: German must not scroll either (SPEC 24.6).
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/s/' + captureToken());
    await page.getByRole('radio', { name: 'Deutsch' }).click();
    await page.getByLabel('Ihr Name').fill('Deutscher Fahrer');
    await page.getByRole('button', { name: 'Weiter' }).click();
    await page.getByRole('button', { name: 'Weiter' }).click();
    await addPhoto(page, 'de-flow.jpg');

    // Screen A in German: heading, a requirement, the box label and the hint.
    await expect(page.getByRole('heading', { name: 'Foto prüfen' })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Text ist scharf' })).toBeVisible();
    await expect(page.locator('label').filter({ hasText: 'Mein Foto erfüllt diese Anforderungen' })).toBeVisible();
    await expect(page.getByTestId('check-hint')).toHaveText('Zum Weiter das Kästchen anhaken');
    await expectNoVerticalScroll(page, 'Foto prüfen (DE)');
    await page.getByTestId('quality-checkbox').check();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();

    // Screen B in German: signature label with box 24, the send hint, Send.
    await expect(page.getByRole('heading', { name: 'Seiten und Unterschrift' })).toBeVisible();
    await expect(page.locator('label').filter({ hasText: 'Feld 24' })).toBeVisible();
    const send = page.getByRole('button', { name: /CMR senden/ });
    await expect(send).toBeDisabled();
    await expect(page.getByTestId('send-hint')).toHaveText('Zum Senden das Unterschrift-Kästchen anhaken');
    await expectNoVerticalScroll(page, 'Seiten und Unterschrift (DE)');
    await tickSignature(page);
    await send.click();

    // The receipt appears right after Send: no waiting screen and no confirm screen.
    await expect(page.getByRole('heading', { name: 'Gesendet. Danke.' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Angaben prüfen')).toHaveCount(0);
    await expect(page.getByText('Ihre Belegnummer')).toBeVisible();
    await expect(page.getByText('Das Büro prüft das Dokument.')).toBeVisible();
    await expect(page.getByRole('link', { name: /Scannen, um diesen Datensatz zu prüfen/ })).toBeVisible();
    const publicId = (await page.getByTestId('receipt-number').textContent())!.trim();
    // The contact sheet (German: Später) is covered by driver-contact.spec.ts.
    await dismissContactSheet(page);
    const row = await recordByPublicId(publicId);

    await page.getByRole('link', { name: 'Status prüfen' }).click();
    await expect(page).toHaveURL(new RegExp(`/status/${row.statusToken}$`));
    await expect(page.getByRole('heading', { name: 'In Prüfung' })).toBeVisible();
    await expect(page.getByText('Ihr CMR wird vom Büro geprüft. Sie müssen nichts tun.')).toBeVisible();
  });
});
