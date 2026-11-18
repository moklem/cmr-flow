import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import pg from 'pg';

export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_e2e';

export const SAMPLE = readFileSync(path.resolve('fixtures/cmr-images/skeleton-sample.jpg'));

export function captureToken(): string {
  // Read inside the test: the state file is written by globalSetup.
  return (
    JSON.parse(readFileSync(path.resolve('tests/e2e/.state.json'), 'utf8')) as {
      captureToken: string;
    }
  ).captureToken;
}

/** First visit: type the name once, keep Delivery, land on the pages step. */
export async function reachPages(page: Page, query = ''): Promise<void> {
  await page.goto('/s/' + captureToken() + query);
  await page.getByLabel('Your name').fill('Flow Driver');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
}

/** Picks a photo; it passes the automatic gate and lands on Screen A (photo check), NOT yet confirmed. */
export async function addPhoto(page: Page, name: string, buffer: Buffer = SAMPLE): Promise<void> {
  await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'image/jpeg', buffer });
  await expect(page.locator(`[data-testid="photo-check"][data-file-name="${name}"]`)).toBeVisible({
    timeout: 15000,
  });
}

/** Screen A: tick the photo check box and click Next; lands on Screen B (pages and signature). */
export async function confirmPhoto(page: Page): Promise<void> {
  await page.getByTestId('quality-checkbox').check();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByTestId('pages-screen')).toBeVisible();
}

/** Takes a photo and confirms it on Screen A; the page is then a thumbnail on Screen B. */
export async function addPage(page: Page, name: string, buffer: Buffer = SAMPLE): Promise<void> {
  await addPhoto(page, name, buffer);
  await confirmPhoto(page);
  await expect(page.locator(`li[data-file-name="${name}"]`)).toHaveCount(1);
}

export const pageOrder = (page: Page) =>
  page
    .locator('li[data-file-name]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-file-name')));

export async function withDb<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export const RECEIPT_RE = /CMR-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}/;

/** One of the generated scenario images; its file stem picks the mock extraction scenario. */
export function fixtureImage(stem: string): Buffer {
  return readFileSync(path.resolve('fixtures/cmr-images', `${stem}.jpg`));
}

/** Screen B: ticks the signature box (SPEC 24.6) so that Send is enabled. */
export async function tickSignature(page: Page): Promise<void> {
  await page.getByTestId('signature-checkbox').check();
}

/**
 * Walks the photo check (Screen A, if it is showing) and the pages and signature screen (Screen B):
 * shows that Next and Send wait for their ticks, clicks Send CMR and returns the receipt number from
 * the done screen. The receipt appears as soon as the upload is acknowledged (or, offline, once it
 * was sent); this never waits for the extraction (SPEC 24.4).
 */
export async function sendAndGetReceipt(
  page: Page,
  opts: { keepContactSheet?: boolean } = {},
): Promise<string> {
  const screenA = page.getByTestId('photo-check');
  const screenB = page.getByTestId('pages-screen');
  await expect(screenA.or(screenB)).toBeVisible({ timeout: 15_000 });
  if (await screenA.isVisible()) {
    await expect(page.getByTestId('photo-preview')).toBeVisible();
    await expect(page.getByTestId('photo-preview-image')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
    await expect(page.getByTestId('check-hint')).toBeVisible();
    await confirmPhoto(page);
  }
  const send = page.getByRole('button', { name: /Send CMR/ });
  await expect(send).toBeDisabled();
  await expect(page.getByTestId('send-hint')).toBeVisible();
  await tickSignature(page);
  await expect(page.getByTestId('send-hint')).toHaveCount(0);
  await expect(send).toBeEnabled();
  await send.click();
  const receipt = page.getByTestId('receipt-number');
  await expect(receipt).toBeVisible({ timeout: 15_000 });
  const number = (await receipt.textContent())!.trim();
  // A phone without a saved contact asks for one over the receipt (SPEC 24.8); other specs skip it.
  if (!opts.keepContactSheet) await dismissContactSheet(page);
  return number;
}

/** Clicks "Not now" (EN), "Später" (DE), "Niet nu" (NL) or "Nie teraz" (PL) when the contact sheet is showing; silent when it is not. */
export async function dismissContactSheet(page: Page): Promise<void> {
  const sheet = page.getByTestId('contact-sheet');
  try {
    await sheet.waitFor({ state: 'visible', timeout: 1_000 });
  } catch {
    return;
  }
  await sheet.getByRole('button', { name: /^(Not now|Später|Niet nu|Nie teraz)$/ }).click();
  await expect(sheet).toHaveCount(0);
}

/** Fills the open contact sheet: picks the option, types the value and the repeat (default: the same). */
export async function fillContact(
  page: Page,
  input: { channel: 'phone' | 'email'; value: string; repeat?: string },
): Promise<void> {
  const sheet = page.getByTestId('contact-sheet');
  await sheet
    .getByRole('radio', {
      name: input.channel === 'phone' ? /^(Mobile number|Handynummer)$/ : /^(Email|E-Mail)$/,
    })
    .click();
  await sheet.locator('input[name=contact]').fill(input.value);
  await sheet.locator('input[name=contact-repeat]').fill(input.repeat ?? input.value);
}

/** Fails when the page or the screen body scrolls vertically (SPEC 24.6: drivers never scroll). */
export async function expectNoVerticalScroll(page: Page, label: string): Promise<void> {
  const m = await page.evaluate(() => {
    const doc = document.scrollingElement!;
    const body = document.querySelector<HTMLElement>('[data-screen-body]');
    return {
      docScroll: doc.scrollHeight,
      inner: window.innerHeight,
      bodyScroll: body?.scrollHeight ?? 0,
      bodyClient: body?.clientHeight ?? 0,
    };
  });
  expect(
    m.docScroll,
    `${label}: document scrollHeight ${m.docScroll} vs innerHeight ${m.inner}`,
  ).toBeLessThanOrEqual(m.inner);
  expect(
    m.bodyScroll,
    `${label}: screen body scrollHeight ${m.bodyScroll} vs clientHeight ${m.bodyClient}`,
  ).toBeLessThanOrEqual(m.bodyClient + 1);
}

/** Bottom edge (CSS px) of the visible button or link with this accessible name. */
export async function primaryBottom(page: Page, name: string | RegExp): Promise<number> {
  const box = await page.getByRole('button', { name }).boundingBox();
  if (!box) throw new Error(`no button ${String(name)} on screen`);
  return box.y + box.height;
}

/** Touch targets under 48 px (checkboxes are measured through their label row, SPEC 24.5); `within` limits the check to one subtree. */
export async function smallTargets(page: Page, within?: string): Promise<string[]> {
  return page.evaluate((rootSelector) => {
    const out: string[] = [];
    const root: ParentNode = (rootSelector ? document.querySelector(rootSelector) : null) ?? document;
    const targets =
      'button, a[href], input:not([type=file]):not([type=checkbox]), [role=radio], label:has(input[type=checkbox])';
    for (const el of root.querySelectorAll<HTMLElement>(targets)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.height < 47.5 || r.width < 47.5)
        out.push(`${el.tagName} ${el.textContent?.trim()} ${r.width}x${r.height}`);
    }
    return out;
  }, within);
}

/** Polls the database until the extraction pipeline finished and the record has the review status. */
export async function waitForRecord(
  publicId: string,
  expected: { reviewStatus: string } = { reviewStatus: 'NEEDS_REVIEW' },
): Promise<RecordRow> {
  let row: RecordRow | undefined;
  await expect
    .poll(
      async () => {
        const found = await withDb(async (db) => {
          const res = await db.query<RecordRow & { pipelineState: string }>(
            `SELECT id, "statusToken", "reviewStatus", "flagCodes", "currentVersion", "pipelineState"
             FROM "CmrRecord" WHERE "publicId" = $1`,
            [publicId],
          );
          return res.rows[0];
        });
        row = found;
        return found ? `${found.pipelineState}/${found.reviewStatus}` : 'missing';
      },
      {
        timeout: 30_000,
        message: `record ${publicId} should be DONE and ${expected.reviewStatus}`,
      },
    )
    .toBe(`DONE/${expected.reviewStatus}`);
  return row!;
}

export type RecordRow = {
  id: string;
  statusToken: string;
  reviewStatus: string;
  flagCodes: string[];
  currentVersion: number;
};

export async function recordByPublicId(publicId: string): Promise<RecordRow> {
  return withDb(async (db) => {
    const res = await db.query<RecordRow>(
      'SELECT id, "statusToken", "reviewStatus", "flagCodes", "currentVersion" FROM "CmrRecord" WHERE "publicId" = $1',
      [publicId],
    );
    return res.rows[0]!;
  });
}
