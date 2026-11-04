import { describe, expect, it } from 'vitest';
import { attestationWireSchema, readAttestation, signedClaimMismatch } from '@/lib/cmr/attestation';

const wire = { qualityOk: true, signed: true, moment: 'delivery_pod', at: '2026-11-04T10:00:00.000Z' };
const stored = {
  qualityOk: true,
  signed: true,
  moment: 'DELIVERY_POD',
  at: '2026-11-04T10:00:00.000Z',
  actorName: 'Jan',
};

describe('attestationWireSchema', () => {
  it('accepts a valid claim', () => {
    expect(attestationWireSchema.safeParse(wire).success).toBe(true);
  });
  it.each([
    ['qualityOk false', { ...wire, qualityOk: false }],
    ['signed false', { ...wire, signed: false }],
    ['missing at', { qualityOk: true, signed: true, moment: 'delivery_pod' }],
    ['missing signed', { qualityOk: true, moment: 'delivery_pod', at: wire.at }],
    ['extra key', { ...wire, extra: 1 }],
    ['unknown moment', { ...wire, moment: 'lunch' }],
    ['non-ISO at', { ...wire, at: 'yesterday' }],
    ['not an object', 'true'],
  ])('rejects %s', (_n, v) => {
    expect(attestationWireSchema.safeParse(v).success).toBe(false);
  });
});

describe('readAttestation', () => {
  it('returns the stored attestation', () => {
    expect(readAttestation({ fileNames: [], attestation: stored })).toEqual(stored);
  });
  it('returns null for null, legacy and malformed meta without throwing', () => {
    expect(readAttestation(null)).toBeNull();
    expect(readAttestation(undefined)).toBeNull();
    expect(readAttestation('x')).toBeNull();
    expect(readAttestation({ fileNames: [] })).toBeNull();
    expect(readAttestation({ attestation: { signed: true } })).toBeNull();
    expect(readAttestation({ attestation: { ...stored, signed: false } })).toBeNull();
  });
});

describe('signedClaimMismatch', () => {
  const a = readAttestation({ attestation: stored });
  it('is true for a signed claim on a DELIVERY_POD flagged POD_INCOMPLETE', () => {
    expect(signedClaimMismatch({ captureMoment: 'DELIVERY_POD', attestation: a, flagCodes: ['POD_INCOMPLETE'] })).toBe(
      true,
    );
  });
  it('is false without attestation, for PICKUP, or without POD_INCOMPLETE', () => {
    expect(
      signedClaimMismatch({ captureMoment: 'DELIVERY_POD', attestation: null, flagCodes: ['POD_INCOMPLETE'] }),
    ).toBe(false);
    expect(signedClaimMismatch({ captureMoment: 'PICKUP', attestation: a, flagCodes: ['POD_INCOMPLETE'] })).toBe(
      false,
    );
    expect(signedClaimMismatch({ captureMoment: 'DELIVERY_POD', attestation: a, flagCodes: ['WEIGHT_MISMATCH'] })).toBe(
      false,
    );
  });
});
