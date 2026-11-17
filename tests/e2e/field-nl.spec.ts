import { expect, test } from '@playwright/test';
import {
  addPhoto,
  captureToken,
  dismissContactSheet,
  expectNoVerticalScroll,
  recordByPublicId,
  tickSignature,
} from './helpers';

// The driver flow in Dutch (D-09: NL covers the driver screens only). The Dutch copy is machine-
// translated by Claude and has NOT been reviewed by a native speaker (D-10); this spec only proves
// that every driver screen has Dutch strings and still fits 360x640 without vertical scrolling.
test.describe('field flow in Dutch', () => {
  test('capture screens, done screen and the status page', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/s/' + captureToken());
    await page.getByRole('radio', { name: 'Nederlands' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'nl');
    await page.getByLabel('Uw naam').fill('Nederlandse chauffeur');
    await page.getByRole('button', { name: 'Doorgaan' }).click();
    await page.getByRole('button', { name: 'Volgende' }).click();
    await addPhoto(page, 'nl-flow.jpg');

    // Screen A in Dutch: heading, a requirement, the box label and the hint.
    await expect(page.getByRole('heading', { name: 'Controleer uw foto' })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Tekst is scherp' })).toBeVisible();
    await expect(page.locator('label').filter({ hasText: 'Mijn foto voldoet aan deze eisen' })).toBeVisible();
    await expect(page.getByTestId('check-hint')).toHaveText('Vink het vakje aan om door te gaan');
    await expectNoVerticalScroll(page, 'Controleer uw foto (NL)');
    await page.getByTestId('quality-checkbox').check();
    await page.getByRole('button', { name: 'Volgende', exact: true }).click();

    // Screen B in Dutch: signature label with box 24, the send hint, Send.
    await expect(page.getByRole('heading', { name: "Pagina's en handtekening" })).toBeVisible();
    await expect(page.locator('label').filter({ hasText: 'vak 24' })).toBeVisible();
    const send = page.getByRole('button', { name: /CMR verzenden/ });
    await expect(send).toBeDisabled();
    await expect(page.getByTestId('send-hint')).toHaveText('Vink het handtekeningvakje aan om te verzenden');
    await expectNoVerticalScroll(page, "Pagina's en handtekening (NL)");
    await tickSignature(page);
    await send.click();

    // The receipt appears right after Send.
    await expect(page.getByRole('heading', { name: 'Verzonden. Bedankt.' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Uw bonnummer')).toBeVisible();
    await expect(page.getByText('Het kantoor controleert het document.')).toBeVisible();
    await expect(page.getByRole('link', { name: /Scan voor dit dossier/ })).toBeVisible();
    const publicId = (await page.getByTestId('receipt-number').textContent())!.trim();
    // The contact sheet over the receipt has its own spec (driver-contact); measure the receipt itself.
    await dismissContactSheet(page);
    await expect(page.getByTestId('verify-qr')).toBeVisible();
    await expectNoVerticalScroll(page, 'Verzonden (NL)');
    const row = await recordByPublicId(publicId);

    await page.getByRole('link', { name: 'Status bekijken' }).click();
    await expect(page).toHaveURL(new RegExp(`/status/${row.statusToken}$`));
    await expect(page.locator('html')).toHaveAttribute('lang', 'nl');
    await expect(page.getByRole('heading', { name: 'In controle' })).toBeVisible();
    await expect(page.getByText('Uw CMR wordt door het kantoor gecontroleerd. U hoeft niets te doen.')).toBeVisible();
  });
});
