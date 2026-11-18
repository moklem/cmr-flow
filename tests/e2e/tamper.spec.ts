import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { tamper } from '../../scripts/tamper-demo';

const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_e2e';

// SPEC section 20, scenario 6: change one stored event behind the application's back and the
// verify page must flip from passed to failed. The record is created through the API so this
// spec does not depend on the capture UI.
test('@scenario6 tampering with a stored event turns the verify page red', async ({ page, request }) => {
  const { captureToken } = JSON.parse(readFileSync(path.resolve('tests/e2e/.state.json'), 'utf8')) as {
    captureToken: string;
  };
  const bytes = readFileSync(path.resolve('fixtures/cmr-images/skeleton-sample.jpg'));

  const res = await request.post('/api/internal/captures', {
    headers: { 'x-capture-token': captureToken },
    multipart: {
      captureKey: randomUUID(),
      captureToken,
      moment: 'delivery_pod',
      actorName: 'Tamper Test Driver',
      deviceId: 'e2e-tamper-device',
      locale: 'en',
      attestation: JSON.stringify({ qualityOk: true, signed: true, moment: 'delivery_pod', at: new Date().toISOString() }),
      pageSha256: createHash('sha256').update(bytes).digest('hex'),
      pages: { name: 'skeleton-sample.jpg', mimeType: 'image/jpeg', buffer: bytes },
    },
  });
  expect(res.status()).toBe(201);
  const { publicId, viewUrl } = (await res.json()) as { publicId: string; viewUrl: string };

  await page.goto(viewUrl);
  await expect(
    page.getByText('Integrity check passed: this record has not changed since it was received'),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
  await expect(page.getByText('Photo received').first()).toBeVisible();

  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    const rec = await client.query<{ id: string }>('SELECT id FROM "CmrRecord" WHERE "publicId" = $1', [publicId]);
    expect(rec.rows).toHaveLength(1);
    await tamper(rec.rows[0]!.id, 1, client);
  } finally {
    await client.end();
  }

  await page.reload();
  await expect(
    page.getByText('Integrity check failed: this record does not match what was received. Contact the office.'),
  ).toBeVisible();
});
