import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type APIRequestContext } from '@playwright/test';
import pg from 'pg';

const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_e2e';

export type ReviewRecord = { id: string; publicId: string; statusToken: string };

/**
 * Creates a record through the public capture API (mock extraction mode) and waits until the
 * worker has finished the extraction. The mock scenario only picks the canned extraction; the
 * review status itself is decided by the real pipeline, so this helper never writes to the
 * database. With automatic approval switched off in the e2e server (AUTO_APPROVE_MIN_MATCH=2, see
 * playwright.config.ts; SPEC 24.15) every finished extraction ends in NEEDS_REVIEW, whatever the scenario: `pod-unsigned-100004` (blocking POD_INCOMPLETE),
 * `pod-reservations-100008` (warn flags only) or `pod-clean-100002` (no flags).
 */
export async function createRecordInReview(
  request: APIRequestContext,
  scenario: string,
  actorName = 'Review Test Driver',
  opts: { moment?: 'delivery_pod' | 'pickup' | 'terminal_arrival' } = {},
): Promise<ReviewRecord> {
  const moment = opts.moment ?? 'delivery_pod';
  const { captureToken } = JSON.parse(readFileSync(path.resolve('tests/e2e/.state.json'), 'utf8')) as {
    captureToken: string;
  };
  // A distinct byte tail per record keeps the pages from looking like duplicates of each other.
  const base = readFileSync(path.resolve('fixtures/cmr-images/skeleton-sample.jpg'));
  const bytes = Buffer.concat([base, Buffer.from(randomUUID())]);

  const res = await request.post('/api/internal/captures', {
    headers: { 'x-capture-token': captureToken },
    multipart: {
      captureKey: randomUUID(),
      captureToken,
      moment,
      actorName,
      deviceId: 'e2e-review-device',
      locale: 'en',
      attestation: JSON.stringify({ qualityOk: true, signed: true, moment, at: new Date().toISOString() }),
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
    let row: { id: string; statusToken: string; reviewStatus: string; pipelineState: string } | undefined;
    await expect
      .poll(
        async () => {
          const r = await client.query<{ id: string; statusToken: string; reviewStatus: string; pipelineState: string }>(
            'SELECT id, "statusToken", "reviewStatus", "pipelineState" FROM "CmrRecord" WHERE "publicId" = $1',
            [publicId],
          );
          row = r.rows[0];
          return row ? `${row.pipelineState}/${row.reviewStatus}` : 'missing';
        },
        { timeout: 30_000, message: `record ${publicId} should be DONE and NEEDS_REVIEW` },
      )
      .toBe('DONE/NEEDS_REVIEW');
    return { id: row!.id, publicId, statusToken: row!.statusToken };
  } finally {
    await client.end();
  }
}
