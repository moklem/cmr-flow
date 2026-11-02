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
