import { randomUUID } from 'node:crypto';
import { sha256Hex } from '@/lib/audit/canonical';
import type { CreateCaptureInput } from '@/lib/cmr/service';
import type { CaptureMoment } from '@/generated/prisma/enums';

export const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_test';

/** A fake but well-formed page; kernel tests never decode images. */
export function page(seed: number, size = 1024) {
  const bytes = new Uint8Array(size);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  for (let i = 3; i < size; i++) bytes[i] = (i * 31 + seed * 7) % 256;
  return { bytes, mime: 'image/jpeg', sha256: sha256Hex(bytes), fileName: `page-${seed}.jpg` };
}

/** A fixed valid driver attestation (SPEC 24.5) for tests that call createCmr directly. */
export function testAttestation(moment: CaptureMoment = 'DELIVERY_POD'): CreateCaptureInput['meta']['attestation'] {
  return { qualityOk: true, signed: true, moment, at: '2026-11-04T10:00:00.000Z' };
}

export function captureInput(overrides: Partial<CreateCaptureInput> = {}): CreateCaptureInput {
  return {
    captureKey: randomUUID(),
    captureLinkToken: 'test-link',
    moment: 'DELIVERY_POD',
    actor: { kind: 'field_user', label: 'Test Driver', deviceId: 'dev-1', locale: 'en' },
    pages: [page(1)],
    meta: { qualityOverrides: [], attestation: testAttestation() },
    ...overrides,
  };
}
