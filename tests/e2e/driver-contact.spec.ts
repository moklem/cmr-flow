import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  addPage,
  addPhoto,
  captureToken,
  dismissContactSheet,
  fillContact,
  reachPages,
  recordByPublicId,
  sendAndGetReceipt,
  tickSignature,
  waitForRecord,
  withDb,
} from './helpers';
import { E2E_CLERK } from './office-users';

// SPEC 24.8: after Send the driver gives ONE contact (mobile number or email), typed twice. It is
// asked until given, saved on the phone and once on the server, changeable from the header menu,
// and shown to the office on the record page. All numbers and addresses here are invented.
const PHONE = '+491701234567';
const PHONE_SPACED = '+49 170 1234567';
const EMAIL = 'driver@example.com';

const sheet = (page: Page) => page.getByTestId('contact-sheet');
const confirm = (page: Page) => sheet(page).getByRole('button', { name: /^(Confirm|Bestätigen)$/ });

async function sendOne(page: Page, name: string): Promise<string> {
  await addPage(page, name);
  return sendAndGetReceipt(page, { keepContactSheet: true });
}

async function deviceId(page: Page): Promise<string> {
  return (await page.evaluate(() => localStorage.getItem('cmrflow.deviceId')))!;
}

/** The server row of this phone; polls because the phone sends it in the background. */
async function expectServerContact(page: Page, channel: string, value: string): Promise<void> {
  const id = await deviceId(page);
  await expect
    .poll(
      async () =>
        withDb(async (db) => {
          const res = await db.query<{ channel: string; value: string }>(
            'SELECT channel, value FROM "DriverContact" WHERE "deviceId" = $1',
            [id],
          );
          return res.rows[0] ? `${res.rows[0].channel}:${res.rows[0].value}` : 'none';
        }),
      { timeout: 15_000, message: 'the phone should send its contact to the server' },
    )
    .toBe(`${channel}:${value}`);
}

async function openMenu(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^(Language|Sprache): / }).click();
}

async function officeLogin(browser: Browser): Promise<Page> {
  const office = await browser.newPage({
    baseURL: 'http://localhost:3100',
    viewport: { width: 1280, height: 800 },
  });
  await office.goto('/login');
  await office.getByLabel('Username').fill(E2E_CLERK.username);
  await office.getByLabel('Password', { exact: true }).fill(E2E_CLERK.password);
  await office.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(office).toHaveURL(/\/inbox$/);
  return office;
}

async function openRecord(office: Page, publicId: string): Promise<void> {
  await waitForRecord(publicId);
  const row = await recordByPublicId(publicId);
  await office.goto(`/cmr/${row.id}`);
  await expect(office.getByTestId('record-title')).toHaveText(publicId);
}

test.describe('driver contact after Send', () => {
  test('asked once, typed twice, kept after reload, changeable, shown to the office', async ({
    page,
    browser,
  }) => {
    await reachPages(page);
    const first = await sendOne(page, 'contact-1.jpg');

    // (a) The receipt is there and the sheet asks for a contact with the why and the which.
    await expect(page.getByTestId('receipt-number')).toHaveText(first);
    await expect(sheet(page)).toBeVisible();
    await expect(
      sheet(page).getByRole('heading', { name: 'How can the office reach you?' }),
    ).toBeVisible();
    await expect(sheet(page).getByRole('radio', { name: 'Mobile number' })).toBeVisible();
    await expect(sheet(page).getByRole('radio', { name: 'Email' })).toBeVisible();
    await expect(
      sheet(page).getByText('the office can reach you and you get paid sooner'),
    ).toBeVisible();
    await expect(sheet(page).getByText('Choose the one you check more often')).toBeVisible();
    await expect(sheet(page).getByText('Only the office sees it')).toBeVisible();
    await expect(sheet(page).getByRole('radio', { name: 'Mobile number' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // (b) Different values and a number without country code are told apart, Confirm stays off.
    await fillContact(page, { channel: 'phone', value: PHONE_SPACED, repeat: '+49 170 1234568' });
    await expect(page.getByTestId('contact-message')).toHaveText('The two entries do not match.');
    await expect(confirm(page)).toBeDisabled();
    await fillContact(page, { channel: 'phone', value: '0170 1234567' });
    await expect(page.getByTestId('contact-message')).toContainText('Start with the country code');
    await expect(confirm(page)).toBeDisabled();

    // (c) A matching valid number shows the international format back, Confirm saves it.
    await sheet(page).locator('input[name=contact]').fill(PHONE_SPACED);
    await sheet(page).locator('input[name=contact-repeat]').fill(PHONE);
    await expect(page.getByTestId('contact-message')).toHaveText(
      `Will be saved as ${PHONE_SPACED}`,
    );
    await expect(confirm(page)).toBeEnabled();
    await confirm(page).click();
    await expect(sheet(page)).toHaveCount(0);
    await expectServerContact(page, 'PHONE', PHONE);

    // (i) The office sees it with a call and a WhatsApp link.
    const office = await officeLogin(browser);
    try {
      await openRecord(office, first);
      const block = office.getByTestId('driver-contact');
      await expect(block.getByTestId('driver-contact-value')).toHaveText(PHONE_SPACED);
      await expect(block.getByRole('link', { name: 'Call' })).toHaveAttribute(
        'href',
        `tel:${PHONE}`,
      );
      await expect(block.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute(
        'href',
        'https://wa.me/491701234567',
      );

      // (d) The next send on the same phone does not ask again.
      await page.getByRole('button', { name: 'Scan next CMR' }).click();
      await page.getByRole('button', { name: 'Next' }).click();
      await sendOne(page, 'contact-2.jpg');
      await expect(sheet(page)).toHaveCount(0);

      // (e) A reload keeps it: the menu shows it, and a further send does not ask either.
      await page.reload();
      await openMenu(page);
      await expect(page.getByTestId('saved-contact')).toContainText(PHONE_SPACED);
      await page.getByRole('button', { name: 'Close' }).click();
      await page.getByRole('button', { name: 'Next' }).click();
      await sendOne(page, 'contact-3.jpg');
      await expect(sheet(page)).toHaveCount(0);

      // (f) Change contact: pre-filled, typed twice again, replaces it on the phone and on the server.
      await openMenu(page);
      await page.getByRole('button', { name: 'Change contact' }).click();
      await expect(sheet(page)).toBeVisible();
      await expect(sheet(page).getByRole('radio', { name: 'Mobile number' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(sheet(page).locator('input[name=contact]')).toHaveValue(PHONE);
      await fillContact(page, { channel: 'email', value: EMAIL, repeat: 'Driver@Example.COM' });
      await expect(confirm(page)).toBeEnabled();
      await confirm(page).click();
      await expect(sheet(page)).toHaveCount(0);
      await openMenu(page);
      await expect(page.getByTestId('saved-contact')).toContainText(EMAIL);
      await expectServerContact(page, 'EMAIL', EMAIL);

      // (i) and the office now offers the email.
      await openRecord(office, first);
      await expect(
        office.getByTestId('driver-contact').getByRole('link', { name: 'Write email' }),
      ).toHaveAttribute('href', `mailto:${EMAIL}`);
      await expect(
        office.getByTestId('driver-contact').getByRole('link', { name: 'Call' }),
      ).toHaveCount(0);
    } finally {
      await office.close();
    }
  });

  test('"Not now" asks again on the next receipt; a phone that gave nothing shows "No contact given" to the office', async ({
    page,
    browser,
  }) => {
    await reachPages(page);
    const first = await sendOne(page, 'later-1.jpg');
    await expect(sheet(page)).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Not now' }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.getByTestId('receipt-number')).toHaveText(first);

    await page.getByRole('button', { name: 'Scan next CMR' }).click();
    await page.getByRole('button', { name: 'Next' }).click();
    await sendOne(page, 'later-2.jpg');
    await expect(sheet(page)).toBeVisible();
    await dismissContactSheet(page);

    const office = await officeLogin(browser);
    try {
      await openRecord(office, first);
      await expect(office.getByTestId('driver-contact-none')).toHaveText(
        'No contact given by the driver',
      );
      await expect(office.getByTestId('driver-contact').getByRole('link')).toHaveCount(0);
    } finally {
      await office.close();
    }
  });

  test('an invalid email is explained and blocks Confirm', async ({ page }) => {
    await reachPages(page);
    await sendOne(page, 'email-1.jpg');
    await fillContact(page, { channel: 'email', value: 'driver@example' });
    await expect(page.getByTestId('contact-message')).toContainText(
      'does not look like a valid email',
    );
    await expect(confirm(page)).toBeDisabled();
    await sheet(page).locator('input[name=contact]').fill(EMAIL);
    await sheet(page).locator('input[name=contact-repeat]').fill(EMAIL);
    await expect(confirm(page)).toBeEnabled();
  });

  // (h) never scrolls, targets of 48 px or more, Confirm where the primary button always is.
  for (const vp of [
    { name: '360x640', size: { width: 360, height: 640 } },
    { name: 'Pixel 7', size: null },
  ]) {
    test(`the sheet fits without scrolling with 48 px targets at ${vp.name}`, async ({ page }) => {
      if (vp.size) await page.setViewportSize(vp.size);
      await reachPages(page);
      await sendOne(page, 'fit-1.jpg');
      await expect(sheet(page)).toBeVisible();

      const scanNext = await page.getByRole('button', { name: 'Scan next CMR' }).boundingBox();

      async function measure(label: string) {
        const m = await page.evaluate(() => {
          const root = document.querySelector<HTMLElement>('[data-testid=contact-sheet]')!;
          const body = root.querySelector<HTMLElement>('[data-screen-body]')!;
          const small: string[] = [];
          for (const el of root.querySelectorAll<HTMLElement>('button, input, [role=radio]')) {
            const r = el.getBoundingClientRect();
            if (r.height < 47.5 || r.width < 47.5)
              small.push(`${el.tagName} ${el.textContent?.trim()} ${r.width}x${r.height}`);
          }
          return {
            bodyScroll: body.scrollHeight,
            bodyClient: body.clientHeight,
            doc: document.scrollingElement!.scrollHeight,
            inner: window.innerHeight,
            small,
          };
        });
        expect(
          m.bodyScroll,
          `${label}: sheet body ${m.bodyScroll} vs ${m.bodyClient}`,
        ).toBeLessThanOrEqual(m.bodyClient + 1);
        expect(m.doc, `${label}: document ${m.doc} vs ${m.inner}`).toBeLessThanOrEqual(m.inner);
        expect(m.small, `${label}: small targets`).toEqual([]);
      }

      await measure('empty sheet');
      const confirmBox = await confirm(page).boundingBox();
      expect(
        Math.abs(confirmBox!.y + confirmBox!.height - (scanNext!.y + scanNext!.height)),
      ).toBeLessThanOrEqual(2);

      // The longest messages: an error line that wraps.
      await fillContact(page, { channel: 'phone', value: '0170 1234567' });
      await expect(page.getByTestId('contact-message')).toContainText(
        'Start with the country code',
      );
      await measure('error message');
      await fillContact(page, { channel: 'phone', value: PHONE_SPACED });
      await expect(page.getByTestId('contact-message')).toContainText('Will be saved as');
      await measure('confirmed value');
    });
  }

  test('German sheet, without scrolling at 360x640', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/s/' + captureToken());
    await page.getByRole('radio', { name: 'Deutsch' }).click();
    await page.getByLabel('Ihr Name').fill('Deutscher Fahrer');
    await page.getByRole('button', { name: 'Weiter' }).click();
    await page.getByRole('button', { name: 'Weiter' }).click();
    await addPhoto(page, 'contact-de.jpg');
    await page.getByTestId('quality-checkbox').check();
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await tickSignature(page);
    await page.getByRole('button', { name: /CMR senden/ }).click();

    await expect(sheet(page)).toBeVisible({ timeout: 15_000 });
    await expect(
      sheet(page).getByRole('heading', { name: 'Wie erreicht Sie das Büro?' }),
    ).toBeVisible();
    await expect(sheet(page).getByRole('radio', { name: 'Handynummer' })).toBeVisible();
    await expect(sheet(page).getByRole('radio', { name: 'E-Mail' })).toBeVisible();
    await expect(sheet(page).getByText('Noch einmal eingeben')).toBeVisible();
    await expect(confirm(page)).toBeDisabled();
    await fillContact(page, { channel: 'phone', value: '0170 1234567' });
    await expect(page.getByTestId('contact-message')).toContainText('Ländervorwahl');
    const m = await page.evaluate(() => {
      const body = document.querySelector<HTMLElement>(
        '[data-testid=contact-sheet] [data-screen-body]',
      )!;
      return { scroll: body.scrollHeight, client: body.clientHeight };
    });
    expect(m.scroll, `German sheet body ${m.scroll} vs ${m.client}`).toBeLessThanOrEqual(
      m.client + 1,
    );
    await fillContact(page, { channel: 'phone', value: PHONE_SPACED, repeat: '+49 170 1234568' });
    await expect(page.getByTestId('contact-message')).toHaveText(
      'Die Eingaben stimmen nicht überein.',
    );
    await sheet(page).getByRole('button', { name: 'Später' }).click();
    await expect(sheet(page)).toHaveCount(0);
  });

  test('a contact that could not be sent stays on the phone and is sent when the signal is back', async ({
    page,
    context,
  }) => {
    await reachPages(page);
    await sendOne(page, 'offline-contact.jpg');
    await context.setOffline(true);
    await fillContact(page, { channel: 'email', value: EMAIL });
    await confirm(page).click();
    await expect(sheet(page)).toHaveCount(0);
    expect(
      await page.evaluate(() => JSON.parse(localStorage.getItem('cmrflow.contact')!).synced),
    ).toBe(false);

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expectServerContact(page, 'EMAIL', EMAIL);
    await expect
      .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('cmrflow.contact')!).synced))
      .toBe(true);
  });
});
