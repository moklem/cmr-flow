/**
 * The driver's attestation: "my photo is readable and complete, and the CMR is signed" (SPEC 24.5).
 * It is the driver's claim, not document evidence. It never feeds lib/validation/evaluate.ts;
 * POD_INCOMPLETE comes only from the extraction of box 24.
 */
import { z } from 'zod';

/** What the phone sends (multipart field `attestation`, JSON). Both flags must be literally true. */
export const attestationWireSchema = z
  .object({
    qualityOk: z.literal(true),
    signed: z.literal(true),
    moment: z.enum(['delivery_pod', 'pickup', 'terminal_arrival']),
    at: z.iso.datetime(),
  })
  .strict();

export type AttestationWire = z.infer<typeof attestationWireSchema>;

/**
 * What is stored in the mutable CmrRecord.meta. The hash-chained `captured` event payload holds the
 * same object WITHOUT `actorName` (records captured before 2026-11-09 still have it there; nothing
 * reads it from the payload, the name always comes from meta).
 */
export const storedAttestationSchema = z.object({
  qualityOk: z.literal(true),
  signed: z.literal(true),
  moment: z.enum(['DELIVERY_POD', 'PICKUP', 'TERMINAL_ARRIVAL']),
  at: z.string().min(1),
  actorName: z.string().min(1),
});

export type StoredAttestation = z.infer<typeof storedAttestationSchema>;

/** The stored attestation of a record, or null for records without one (legacy, API, malformed). Never throws. */
export function readAttestation(meta: unknown): StoredAttestation | null {
  if (typeof meta !== 'object' || meta === null) return null;
  const parsed = storedAttestationSchema.safeParse((meta as { attestation?: unknown }).attestation);
  return parsed.success ? parsed.data : null;
}

/**
 * True when the driver claimed "signed" on a delivery proof but the extraction found no receiver
 * signature or stamp (POD_INCOMPLETE). The block stays; the office is told plainly.
 */
export function signedClaimMismatch(args: {
  captureMoment: string | null | undefined;
  attestation: StoredAttestation | null;
  flagCodes: readonly string[];
}): boolean {
  return (
    args.attestation !== null &&
    args.attestation.signed &&
    args.captureMoment === 'DELIVERY_POD' &&
    args.flagCodes.includes('POD_INCOMPLETE')
  );
}
