import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import pg from 'pg';

export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_e2e';

export const SAMPLE = readFileSync(path.resolve('fixtures/cmr-images/skeleton-sample.jpg'));

export function captureToken(): string {
  // Read inside the test: the state file is written by globalSetup.
  return (JSON.parse(readFileSync(path.resolve('tests/e2e/.state.json'), 'utf8')) as { captureToken: string })
    .captureToken;
}

/** First visit: type the name once, keep Delivery, land on the pages step. */
export async function reachPages(page: Page, query = ''): Promise<void> {
  await page.goto('/s/' + captureToken() + query);
  await page.getByLabel('Your name').fill('Flow Driver');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
}

export async function addPhoto(page: Page, name: string, buffer: Buffer = SAMPLE): Promise<void> {
  await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'image/jpeg', buffer });
  await expect(page.locator(`li[data-file-name="${name}"]`)).toHaveCount(1, { timeout: 15000 });
}

export const pageOrder = (page: Page) =>
  page.locator('li[data-file-name]').evaluateAll((els) => els.map((e) => e.getAttribute('data-file-name')));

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

/** Ticks the driver's one confirmation (readable and signed, SPEC 24.5) so that Send is enabled. */
export async function tickAttestation(page: Page): Promise<void> {
  await page.getByTestId('attest-checkbox').check();
}

/**
 * Checks the whole-photo preview and loupe, shows that Send waits for the one confirmation, ticks
 * it, clicks Send CMR and returns the receipt number from the done screen. The receipt appears as
 * soon as the upload is acknowledged (or, offline, once it was sent); this never waits for the
 * extraction (SPEC 24.4).
 */
export async function sendAndGetReceipt(page: Page): Promise<string> {
  await expect(page.getByTestId('photo-preview')).toBeVisible();
  await expect(page.getByTestId('photo-loupe')).toBeVisible();
  const send = page.getByRole('button', { name: /Send CMR/ });
  await expect(send).toBeDisabled();
  await expect(page.getByTestId('send-hint')).toBeVisible();
  await tickAttestation(page);
  await expect(page.getByTestId('send-hint')).toHaveCount(0);
  await expect(send).toBeEnabled();
  await send.click();
  const receipt = page.getByTestId('receipt-number');
  await expect(receipt).toBeVisible({ timeout: 15_000 });
  return (await receipt.textContent())!.trim();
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
      { timeout: 30_000, message: `record ${publicId} should be DONE and ${expected.reviewStatus}` },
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
