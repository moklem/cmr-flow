import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { LOCALE_NAMES, type Locale } from '../../i18n/locales';
import { createRecordInReview } from './helpers/force-review';
import {
  expectAxeClean,
  expectBaseFont,
  expectOnePrimary,
  expectTargets48,
  expectTextFloor,
} from './helpers/a11y';
import {
  addPhoto,
  captureToken,
  confirmPhoto,
  expectNoVerticalScroll,
  reachPages,
  tickSignature,
  withDb,
} from './helpers';
import { E2E_CLERK } from './office-users';

// NFR-04 / D-11 / D-20: every driver screen is measured against WCAG 2.x A and AA (axe), the 48 px
// touch target rule, the 18 px body font, the 16 px text floor and "one primary action per screen
// state". Nothing in the assertions is relaxed to make a screen pass. The NL and PL copy is machine
// translated (D-10); this spec only checks that it fits and stays readable.

const ORDER = 'DSV-RD-2026-100007';

/** The five measurements on the current screen state. `primaries` is 1 except on a dialog without a main action. */
async function checkScreen(
  page: Page,
  label: string,
  opts: { primaries?: number; within?: string } = {},
): Promise<void> {
  // axe always looks at the whole page; the size rules look at `within` when the page has desktop
  // office chrome around the content under test (the QR sheets).
  await expectAxeClean(page, label);
  await expectTargets48(page, label, opts.within);
  await expectBaseFont(page);
  await expectTextFloor(page, 16, label, opts.within);
  await expectOnePrimary(page, label, opts.primaries ?? 1);
}

/** Clicks the one primary button of the action bar, whatever the language. */
const clickPrimary = (page: Page) => page.locator('[data-testid="action-bar"] button.bg-accent').click();

async function insertArrival(): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await withDb((db) =>
    db.query(
      `INSERT INTO "Arrival" (token, "dsvOrderId", terminal, gate, "createdBy") VALUES ($1, $2, 'Terminal A11y', '5', 'e2e')`,
      [token, ORDER],
    ),
  );
  return token;
}

async function viewTokenOf(cmrId: string): Promise<string> {
  return withDb(async (db) => {
    const r = await db.query<{ token: string }>(
      `SELECT token FROM "ShareLink" WHERE "cmrId" = $1 AND scope = 'VIEW' ORDER BY "createdAt" LIMIT 1`,
      [cmrId],
    );
    return r.rows[0]!.token;
  });
}

test.describe('driver screens: accessibility and size rules (EN)', () => {
  test('language and name, moment, language dialog', async ({ page }) => {
    await page.goto('/s/' + captureToken());
    await expect(page.getByLabel('Your name')).toBeVisible();
    await checkScreen(page, 'language and name');

    // The language dialog is a modal with only secondary and text actions: it has no primary of its own.
    await page.locator('header button[aria-label]').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await checkScreen(page, 'language dialog', { primaries: 0 });
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.getByLabel('Your name').fill('Access Driver');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'What are you photographing?' })).toBeVisible();
    await checkScreen(page, 'moment');
  });

  test('quality sheet, photo check, pages and signature', async ({ page }) => {
    await reachPages(page);

    // The quality gate sheet (a native modal dialog) for a blurred photo.
    const blurred = readFileSync(path.resolve('fixtures/cmr-images/skeleton-blurred.jpg'));
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'blurred.jpg', mimeType: 'image/jpeg', buffer: blurred });
    const sheet = page.getByRole('dialog', { name: 'Photo is blurry. Take it again?' });
    await expect(sheet).toBeVisible();
    await checkScreen(page, 'quality sheet');
    await sheet.getByRole('button', { name: 'Retake photo' }).click();
    await expect(sheet).toBeHidden();

    await addPhoto(page, 'a11y.jpg');
    await checkScreen(page, 'photo check');
    await confirmPhoto(page);
    await checkScreen(page, 'pages and signature');
  });

  test('queued banner, receipt with contact sheet, receipt, then status and verify pages', async ({
    page,
    context,
    request,
  }) => {
    await reachPages(page);
    await addPhoto(page, 'queued.jpg');
    await confirmPhoto(page);

    // Offline: Send queues the capture and the banner appears.
    await context.setOffline(true);
    await tickSignature(page);
    await page.getByRole('button', { name: /Send CMR/ }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Waiting for signal' })).toBeVisible();
    await checkScreen(page, 'queued banner');

    // Back online: the receipt, and the contact sheet over it (a phone without a saved contact is asked).
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByTestId('contact-sheet')).toBeVisible({ timeout: 20_000 });
    await checkScreen(page, 'contact sheet');
    await page.getByTestId('contact-sheet').getByRole('button', { name: 'Not now' }).click();
    await expect(page.getByTestId('contact-sheet')).toHaveCount(0);
    await expect(page.getByTestId('receipt-number')).toBeVisible();
    await checkScreen(page, 'receipt');

    // Status and verify pages of a finished record (read-only public pages, no login).
    const rec = await createRecordInReview(request, 'pod-noref-unmatched', 'A11y Driver');
    await page.goto('/status/' + rec.statusToken);
    await expect(page.getByTestId('status-card')).toBeVisible();
    await checkScreen(page, 'status page', { primaries: 0 });

    await page.goto('/v/' + (await viewTokenOf(rec.id)));
    await expect(page.getByText('Integrity check passed').first()).toBeVisible();
    await checkScreen(page, 'verify page', { primaries: 0 });
  });

  test('arrival page', async ({ page }) => {
    const token = await insertArrival();
    await page.goto(`/a/${token}`);
    await expect(page.getByTestId('arrival-terminal')).toHaveText('Terminal A11y');
    await checkScreen(page, 'arrival page');
  });

  test('QR sheets (office session)', async ({ page }, testInfo) => {
    // The office is a desktop surface checked on Chromium only (as the office specs are).
    test.skip(testInfo.project.name !== 'Pixel 7', 'office pages run on the Chromium project only');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/login');
    await page.getByLabel('Username').fill(E2E_CLERK.username);
    await page.getByLabel('Password', { exact: true }).fill(E2E_CLERK.password);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(page).toHaveURL(/\/inbox$/);

    await page.goto(`/capture-links/${captureToken()}/print`);
    await expect(page.getByTestId('capture-sheet')).toBeVisible();
    // The office navigation is desktop chrome (40 px items, min viewport 1024) and not a driver
    // screen; the size rules apply to the printable sheet, axe to the whole page.
    await checkScreen(page, 'capture link QR sheet', { primaries: 1, within: '[data-testid="capture-sheet"]' });

    const arrival = await insertArrival();
    await page.goto(`/arrivals/${arrival}/print`);
    await expect(page.getByTestId('arrival-sheet')).toBeVisible();
    await checkScreen(page, 'arrival QR sheet', { primaries: 1, within: '[data-testid="arrival-sheet"]' });
  });
});

// The long, language-dependent screens in every driver language at the smallest phone (360x640).
for (const locale of ['de', 'nl', 'pl'] as const satisfies readonly Locale[]) {
  test.describe(`driver screens in ${locale}`, () => {
    test(`photo check, pages and signature, receipt (${locale})`, async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 640 });
      await page.goto('/s/' + captureToken());
      await page.getByRole('radio', { name: LOCALE_NAMES[locale] }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await page.locator('#actor-name').fill('Locale Driver');
      await clickPrimary(page);
      await clickPrimary(page);
      await addPhoto(page, `a11y-${locale}.jpg`);

      await checkScreen(page, `photo check (${locale})`);
      await expectNoVerticalScroll(page, `photo check (${locale})`);
      await page.getByTestId('quality-checkbox').check();
      await clickPrimary(page);
      await expect(page.getByTestId('pages-screen')).toBeVisible();

      await checkScreen(page, `pages and signature (${locale})`);
      await expectNoVerticalScroll(page, `pages and signature (${locale})`);
      await tickSignature(page);
      await clickPrimary(page);

      await expect(page.getByTestId('receipt-number')).toBeVisible({ timeout: 15_000 });
      const sheet = page.getByTestId('contact-sheet');
      await expect(sheet).toBeVisible();
      await checkScreen(page, `contact sheet (${locale})`);
      // The receipt body sits first in the DOM behind the sheet, so measure the sheet's own body.
      const own = await sheet.locator('[data-screen-body]').evaluate((el) => ({ s: el.scrollHeight, c: el.clientHeight }));
      expect(own.s, `contact sheet (${locale}): body scrollHeight ${own.s} vs clientHeight ${own.c}`).toBeLessThanOrEqual(
        own.c + 1,
      );
      await sheet.getByRole('button', { name: /^(Not now|Später|Niet nu|Nie teraz)$/ }).click();
      await expect(sheet).toHaveCount(0);
      await checkScreen(page, `receipt (${locale})`);
      await expectNoVerticalScroll(page, `receipt (${locale})`);
    });
  });
}
