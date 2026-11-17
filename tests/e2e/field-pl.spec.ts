import { expect, test } from '@playwright/test';
import {
  addPhoto,
  captureToken,
  dismissContactSheet,
  expectNoVerticalScroll,
  recordByPublicId,
  tickSignature,
} from './helpers';

// The driver flow in Polish (D-09: PL covers the driver screens only). The Polish copy is machine-
// translated by Claude and has NOT been reviewed by a native speaker (D-10). Polish is the longest
// language, so this spec proves every driver screen fits 360x640 without vertical scrolling.
test.describe('field flow in Polish', () => {
  test('capture screens, done screen and the status page', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/s/' + captureToken());
    await page.getByRole('radio', { name: 'Polski' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await page.getByLabel('Twoje imię i nazwisko').fill('Polski kierowca');
    await page.getByRole('button', { name: 'Dalej' }).click();
    await page.getByRole('button', { name: 'Dalej' }).click();
    await addPhoto(page, 'pl-flow.jpg');

    // Screen A in Polish: heading, a requirement, the box label and the hint.
    await expect(page.getByRole('heading', { name: 'Sprawdź zdjęcie' })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Tekst jest ostry' })).toBeVisible();
    await expect(page.locator('label').filter({ hasText: 'Moje zdjęcie spełnia te wymagania' })).toBeVisible();
    await expect(page.getByTestId('check-hint')).toHaveText('Zaznacz pole, aby przejść dalej');
    await expectNoVerticalScroll(page, 'Sprawdź zdjęcie (PL)');
    await page.getByTestId('quality-checkbox').check();
    await page.getByRole('button', { name: 'Dalej', exact: true }).click();

    // Screen B in Polish: signature label with box 24, the send hint, Send.
    await expect(page.getByRole('heading', { name: 'Strony i podpis' })).toBeVisible();
    await expect(page.locator('label').filter({ hasText: 'pole 24' })).toBeVisible();
    const send = page.getByRole('button', { name: /Wyślij CMR/ });
    await expect(send).toBeDisabled();
    await expect(page.getByTestId('send-hint')).toHaveText('Zaznacz pole podpisu, aby wysłać');
    await expectNoVerticalScroll(page, 'Strony i podpis (PL)');
    await tickSignature(page);
    await send.click();

    // The receipt appears right after Send.
    await expect(page.getByRole('heading', { name: 'Wysłano. Dziękujemy.' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Twój numer potwierdzenia')).toBeVisible();
    await expect(page.getByText('Biuro sprawdza dokument.')).toBeVisible();
    await expect(page.getByRole('link', { name: /Zeskanuj, aby sprawdzić ten rekord/ })).toBeVisible();
    const publicId = (await page.getByTestId('receipt-number').textContent())!.trim();
    // The contact sheet over the receipt has its own spec (driver-contact); measure the receipt itself.
    await dismissContactSheet(page);
    await expect(page.getByTestId('verify-qr')).toBeVisible();
    await expectNoVerticalScroll(page, 'Wysłano (PL)');
    const row = await recordByPublicId(publicId);

    await page.getByRole('link', { name: 'Sprawdź status' }).click();
    await expect(page).toHaveURL(new RegExp(`/status/${row.statusToken}$`));
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(page.getByRole('heading', { name: 'W kontroli' })).toBeVisible();
    await expect(page.getByText('Biuro sprawdza Twój CMR. Nie musisz nic robić.')).toBeVisible();
  });
});
