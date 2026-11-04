import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAttestation, signedClaimMismatch } from '@/lib/cmr/attestation';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { createCmr } from '@/lib/cmr/service';
import { createPrismaClient } from '@/lib/db';
import { MockExtractionClient } from '@/lib/extraction/mock';
import { runExtraction } from '@/lib/extraction/pipeline';
import { getBoss } from '@/lib/jobs/boss';
import { captureInput, page, testAttestation, TEST_URL } from './helpers';

// The driver's "signed" tick is a claim, never evidence (SPEC 24.5): POD_INCOMPLETE comes only
// from the extraction of box 24, and the office record page shows the mismatch.
process.env.DATABASE_URL = TEST_URL;
process.env.MOCK_LATENCY_MS = '0';
process.env.EXTRACTION_MODE = 'mock';
const db = createPrismaClient(TEST_URL, 10);
const client = new MockExtractionClient();

async function captureAndExtract(scenario: string) {
  const { record } = await createCmr(
    captureInput({
      pages: [page(1), page(2)],
      meta: { qualityOverrides: [], attestation: testAttestation('DELIVERY_POD'), mockScenario: scenario },
    }),
    { db },
  );
  await runExtraction(record.id, { client });
  return db.cmrRecord.findUniqueOrThrow({ where: { id: record.id } });
}

beforeAll(async () => {
  await getBoss();
});

afterAll(async () => {
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('driver attestation is a claim, not evidence', () => {
  it('an unsigned delivery proof attested as signed keeps POD_INCOMPLETE and waits for review', async () => {
    const row = await captureAndExtract('pod-unsigned-100004');
    expect(readAttestation(row.meta)?.signed).toBe(true);
    expect(row.flagCodes).toContain('POD_INCOMPLETE');
    expect(row.reviewStatus).toBe('NEEDS_REVIEW');
    expect(
      signedClaimMismatch({
        captureMoment: row.captureMoment,
        attestation: readAttestation(row.meta),
        flagCodes: row.flagCodes,
      }),
    ).toBe(true);
    expect((await verifyRecord(row.id, db)).valid).toBe(true);
  });

  it('a clean signed delivery proof with the same attestation has no POD_INCOMPLETE and no mismatch', async () => {
    const row = await captureAndExtract('pod-clean-100002');
    expect(readAttestation(row.meta)?.signed).toBe(true);
    expect(row.flagCodes).not.toContain('POD_INCOMPLETE');
    expect(
      signedClaimMismatch({
        captureMoment: row.captureMoment,
        attestation: readAttestation(row.meta),
        flagCodes: row.flagCodes,
      }),
    ).toBe(false);
  });
});
