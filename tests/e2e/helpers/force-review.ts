import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type APIRequestContext } from '@playwright/test';
import pg from 'pg';

const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_e2e';

export type ReviewRecord = { id: string; publicId: string; statusToken: string };

/**
 * Creates a record through the public capture API (mock extraction mode) and waits until the
 * worker has moved it to NEEDS_REVIEW. The mock scenario only picks the canned extraction; the
 * review status itself is decided by the real pipeline, so this helper never writes to the
 * database. Scenarios used by the office specs end in review both before and after plan 01-08:
 * `pod-unsigned-100004` (blocking flag once matching exists) and `pod-reservations-100008`
 * (warn flags only). Pass `expected: 'APPROVED'` for a scenario the rules auto-approve
 * (`pod-clean-100002`, plan 01-08).
 */
export async function createRecordInReview(
  request: APIRequestContext,
  scenario: string,
  actorName = 'Review Test Driver',
  expected: 'NEEDS_REVIEW' | 'APPROVED' = 'NEEDS_REVIEW',
): Promise<ReviewRecord> {
  const { captureToken } = JSON.parse(readFileSync(path.resolve('tests/e2e/.state.json'), 'utf8')) as {
    captureToken: string;
  };
  // A distinct byte tail per record keeps the pages from looking like duplicates of each other.
  const base = readFileSync(path.resolve('fixtures/cmr-images/skeleton-sample.jpg'));
  const bytes = Buffer.concat([base, Buffer.from(randomUUID())]);

  const res = await request.post('/api/internal/captures', {
    multipart: {
      captureKey: randomUUID(),
      captureToken,
      moment: 'delivery_pod',
      actorName,
      deviceId: 'e2e-review-device',
      locale: 'en',
      mockScenario: scenario,
      pageSha256: createHash('sha256').update(bytes).digest('hex'),
      pages: { name: 'review.jpg', mimeType: 'image/jpeg', buffer: bytes },
    },
  });
  expect(res.status()).toBe(201);
  const { publicId } = (await res.json()) as { publicId: string };

  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    let row: { id: string; statusToken: string; reviewStatus: string } | undefined;
    await expect
      .poll(
        async () => {
          const r = await client.query<{ id: string; statusToken: string; reviewStatus: string }>(
            'SELECT id, "statusToken", "reviewStatus" FROM "CmrRecord" WHERE "publicId" = $1',
            [publicId],
          );
          row = r.rows[0];
          return row?.reviewStatus;
        },
        { timeout: 30_000, message: `record ${publicId} should reach ${expected}` },
      )
      .toBe(expected);
    return { id: row!.id, publicId, statusToken: row!.statusToken };
  } finally {
    await client.end();
  }
}
