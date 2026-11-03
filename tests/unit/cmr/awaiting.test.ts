import { describe, expect, it } from 'vitest';
import { isAwaitingPhoneConfirmation, PHONE_CONFIRM_GRACE_MS, type AwaitingInput } from '@/lib/cmr/awaiting';

const now = new Date('2026-11-03T12:00:00.000Z');
const base: AwaitingInput = {
  origin: 'PAPER',
  pipelineState: 'DONE',
  reviewStatus: 'NEEDS_REVIEW',
  decidedBy: null,
  flagCodes: [],
  createdAt: new Date(now.getTime() - 60_000),
  confirmed: false,
};
const check = (over: Partial<AwaitingInput> = {}, at: Date = now) => isAwaitingPhoneConfirmation({ ...base, ...over }, at);

describe('isAwaitingPhoneConfirmation (SPEC 24.3, plan 01-12)', () => {
  it('is true for a read paper capture the phone has not confirmed yet', () => {
    expect(check()).toBe(true);
  });

  it('also holds for a system approval that happened before the confirmation', () => {
    expect(check({ reviewStatus: 'APPROVED', decidedBy: 'system' })).toBe(true);
  });

  it('is false once the phone confirmed', () => {
    expect(check({ confirmed: true })).toBe(false);
  });

  it('is false while the document is still being read or when reading failed (no confirm screen yet)', () => {
    expect(check({ pipelineState: 'READING', reviewStatus: 'PROCESSING' })).toBe(false);
    expect(check({ pipelineState: 'FAILED' })).toBe(false);
  });

  it('is false for a document that is not a CMR, a rejection and a decision by the office', () => {
    expect(check({ flagCodes: ['NOT_A_CMR'] })).toBe(false);
    expect(check({ reviewStatus: 'REJECTED' })).toBe(false);
    expect(check({ reviewStatus: 'APPROVED', decidedBy: 'office' })).toBe(false);
  });

  it('is false for digital records', () => {
    expect(check({ origin: 'DIGITAL' })).toBe(false);
  });

  it('stops after the grace period (the person left without confirming)', () => {
    const created = new Date('2026-11-03T11:00:00.000Z');
    expect(check({ createdAt: created }, new Date(created.getTime() + PHONE_CONFIRM_GRACE_MS - 1))).toBe(true);
    expect(check({ createdAt: created }, new Date(created.getTime() + PHONE_CONFIRM_GRACE_MS))).toBe(false);
  });
});
