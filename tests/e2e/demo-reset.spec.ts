import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { truncateCaptured } from '../../lib/demo/reset';
import { captureToken, withDb } from './helpers';
import { expectAxeClean, expectOnePrimary, expectTargets48, expectTextFloor } from './helpers/a11y';
import { E2E_ADMIN, E2E_CLERK } from './office-users';

// D-16: the admin demo reset. ALLOW_DEMO_RESET is true in the e2e web server env (playwright.config.ts)
// and the web server is pinned to the `_e2e` database. The reset deletes the records of the other specs,
// which create their own data per test. The seeded records depend on the committed recording set, so the
// assertions use the arithmetic seeded + missing = list length, not fixed counts.
test.use({ viewport: { width: 1280, height: 800 } });

const ORIGIN = 'http://localhost:3100';
const LIST_LENGTH = (JSON.parse(readFileSync(path.resolve('fixtures/demo-records.json'), 'utf8')) as unknown[]).length;

async function login(page: Page, user: { username: string; password: string }) {
  await page.goto('/login');
  const button = page.getByRole('button', { name: 'Log in', exact: true });
  // The form can hydrate after the first fill: the fill is then lost and the button stays disabled
  // (it is disabled while a field is empty), so fill again until the button is enabled.
  await expect(async () => {
    await page.getByLabel('Username').fill(user.username);
    await page.getByLabel('Password', { exact: true }).fill(user.password);
    await expect(button).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await button.click();
  await expect(page).toHaveURL(/\/inbox$/);
}

test.describe('demo reset (D-16)', () => {
  // The seeded demo records are real records of order 100002 and others. Later specs create mock records
  // for the same orders and would see DUPLICATE_SUSPECTED, so this spec leaves the database as it found it:
  // no captured data (the same truncate the reset itself uses; the triggers are re-enabled in its finally).
  test.afterAll(async () => {
    await withDb((db) => truncateCaptured(db));
  });

  test('a clerk cannot open the page, sees no entry and is refused by the endpoint', async ({ page, request }) => {
    await login(page, E2E_CLERK);
    await expect(page.getByRole('link', { name: 'Demo reset' })).toHaveCount(0);
    await page.goto('/admin/demo');
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(page.getByTestId('demo-reset')).toHaveCount(0);

    const res = await page.request.post('/api/internal/office/demo-reset', {
      data: { confirm: 'RESET' },
      headers: { origin: ORIGIN },
    });
    expect(res.status()).toBe(403);
    const anon = await request.post('/api/internal/office/demo-reset', {
      data: { confirm: 'RESET' },
      headers: { origin: ORIGIN },
    });
    expect(anon.status()).toBe(401);
  });

  test('an admin needs the typed word, resets, and the inbox shows what was seeded', async ({ page, request }) => {
    await login(page, E2E_ADMIN);
    await page.getByRole('link', { name: 'Demo reset' }).click();
    await expect(page).toHaveURL(/\/admin\/demo$/);
    await expect(page.getByRole('link', { name: 'Demo reset' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: 'Demo reset', level: 1 })).toBeVisible();

    // accessibility rules for the new screen (D-11): axe, 48 px targets, 16 px floor, one primary action
    await expectAxeClean(page, 'demo reset (EN)');
    await expectTargets48(page, 'demo reset (EN)', '[data-testid=demo-reset]');
    await expectTextFloor(page, 16, 'demo reset (EN)');
    await expectOnePrimary(page, 'demo reset (EN)');

    const button = page.getByRole('button', { name: 'Reset demo data' });
    const field = page.getByLabel('Type RESET to confirm');
    await expect(button).toBeDisabled();
    await field.fill('reset');
    await expect(button).toBeDisabled();
    await field.fill('RESET ');
    await expect(button).toBeDisabled();
    await field.fill('RESET');
    await expect(button).toBeEnabled();

    const responded = page.waitForResponse((r) => r.url().endsWith('/api/internal/office/demo-reset') && r.request().method() === 'POST');
    await button.click();
    const res = await responded;
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { ok: boolean; seeded: string[]; missing: string[]; orders: number };
    expect(body.ok).toBe(true);
    expect(body.orders).toBe(10);
    expect(body.seeded.length + body.missing.length).toBe(LIST_LENGTH);

    const summary = page.getByTestId('demo-reset-summary');
    await expect(summary).toBeVisible();
    await expect(summary.getByTestId('demo-reset-counts')).toContainText(
      `${body.seeded.length} demo records seeded, ${body.missing.length} skipped`,
    );
    await expect(field).toHaveValue('');
    await expect(button).toBeDisabled();
    await expectOnePrimary(page, 'demo reset after the reset');

    // the inbox is consistent with what the response says
    await summary.getByRole('link', { name: 'Open the inbox' }).click();
    await expect(page).toHaveURL(/\/inbox$/);
    if (body.seeded.length > 0) {
      await expect(page.getByTestId('inbox-row')).toHaveCount(body.seeded.length);
    } else {
      await expect(page.getByTestId('inbox-empty')).toBeVisible();
    }

    // printed QR codes stay valid: the capture link of the specs still resolves
    expect((await request.get(`/api/internal/capture-links/${captureToken()}`)).status()).toBe(200);
  });

  test('the page meets the same rules in German', async ({ page }) => {
    // log in first (the login labels are English), then switch the office to German
    await login(page, E2E_ADMIN);
    await page.context().addCookies([{ name: 'NEXT_LOCALE', value: 'de', url: ORIGIN }]);
    await page.goto('/admin/demo');
    await expect(page.getByRole('heading', { name: 'Demo-Reset', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Demo-Reset' })).toHaveAttribute('aria-current', 'page');
    await expectAxeClean(page, 'demo reset (DE)');
    await expectTargets48(page, 'demo reset (DE)', '[data-testid=demo-reset]');
    await expectTextFloor(page, 16, 'demo reset (DE)');
    await expectOnePrimary(page, 'demo reset (DE)');
    await expect(page.getByRole('button', { name: 'Demo-Daten zurücksetzen' })).toBeDisabled();
    await page.getByLabel('Zur Bestätigung RESET eingeben').fill('RESET');
    await expect(page.getByRole('button', { name: 'Demo-Daten zurücksetzen' })).toBeEnabled();
  });
});
