import { expect, test } from '@playwright/test';
import { addPhoto, captureToken, pageOrder } from './helpers';

test.describe('capture flow', () => {
  test('moment is preselected, pages can be reordered, removed and restored', async ({ page }) => {
    await page.goto('/s/' + captureToken());
    await expect(page.getByRole('heading', { name: 'Choose your language' })).toBeVisible();
    await page.getByLabel('Your name').fill('Flow Driver');
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(page.getByRole('heading', { name: 'What are you photographing?' })).toBeVisible();
    await expect(page.getByRole('radio', { name: /Delivery \(signed by receiver\)/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.getByRole('button', { name: 'Next' }).click();

    for (const name of ['a.jpg', 'b.jpg', 'c.jpg']) await addPhoto(page, name);
    expect(await pageOrder(page)).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);

    // Page 3 up: a, c, b
    await page.getByRole('listitem').nth(2).getByRole('button', { name: 'Move up' }).click();
    expect(await pageOrder(page)).toEqual(['a.jpg', 'c.jpg', 'b.jpg']);
    await expect(page.getByRole('listitem').nth(0).getByText('Page 1 of 3')).toBeVisible();

    // Remove page 1, then undo within 6 s: back to a, c, b
    await page.getByRole('listitem').nth(0).getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByText('Page removed.')).toBeVisible();
    expect(await pageOrder(page)).toEqual(['c.jpg', 'b.jpg']);
    await page.getByRole('button', { name: 'Undo' }).click();
    expect(await pageOrder(page)).toEqual(['a.jpg', 'c.jpg', 'b.jpg']);
    await expect(page.getByText('Page removed.')).toBeHidden();

    // Fourth page disables Add another page
    await addPhoto(page, 'd.jpg');
    await expect(page.getByRole('button', { name: 'Add another page' })).toBeDisabled();
    await expect(page.getByText('Maximum 4 pages')).toBeVisible();

    // Touch targets in the field flow (UI-SPEC: at least 48 px)
    const small = await page.evaluate(() => {
      const out: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>('button, a[href], input:not([type=file]), [role=radio]')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.height < 47.5 || r.width < 47.5) out.push(`${el.tagName} ${el.textContent?.trim()} ${r.width}x${r.height}`);
      }
      return out;
    });
    expect(small).toEqual([]);
  });

  test('language and name survive a reload', async ({ page }) => {
    await page.goto('/s/' + captureToken());
    await page.getByRole('radio', { name: 'Deutsch' }).click();
    await expect(page.getByRole('heading', { name: 'Sprache wählen' })).toBeVisible();
    await page.getByLabel('Ihr Name').fill('Persist Fahrer');
    await page.getByRole('button', { name: 'Weiter' }).click();
    await expect(page.getByRole('heading', { name: 'Was fotografieren Sie?' })).toBeVisible();

    await page.reload();
    // The language step is skipped on the second visit and the language is kept.
    await expect(page.getByRole('heading', { name: 'Was fotografieren Sie?' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  });

  test('empty name shows the validation message', async ({ page }) => {
    await page.goto('/s/' + captureToken());
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Please enter your name so we know who sent this.')).toBeVisible();
    await expect(page.getByLabel('Your name')).toBeFocused();
  });
});

