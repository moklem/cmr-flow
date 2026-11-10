import { describe, expect, it } from 'vitest';
import { derivePodStatus, hasBlockingFlag, isDeliveryProof, podComplete, type PodRecord } from '@/lib/cmr/pod';

const rec = (over: Partial<PodRecord> = {}): PodRecord => ({
  captureMoment: 'DELIVERY_POD',
  stage: 'CAPTURED',
  reviewStatus: 'NEEDS_REVIEW',
  pipelineState: 'DONE',
  flagCodes: [],
  ...over,
});

describe('podComplete', () => {
  it('is true for a finished delivery proof without POD_INCOMPLETE', () => {
    expect(podComplete(rec())).toBe(true);
  });
  it('is false for a pickup capture', () => {
    expect(podComplete(rec({ captureMoment: 'PICKUP' }))).toBe(false);
  });
  it('is false while the pipeline has not finished', () => {
    expect(podComplete(rec({ pipelineState: 'READING' }))).toBe(false);
  });
  it('is false when POD_INCOMPLETE is present', () => {
    expect(podComplete(rec({ flagCodes: ['POD_INCOMPLETE'] }))).toBe(false);
  });
});

describe('isDeliveryProof', () => {
  it('accepts DELIVERY_POD and a DELIVERED digital record, rejects the rest', () => {
    expect(isDeliveryProof({ captureMoment: 'DELIVERY_POD', stage: 'CAPTURED' })).toBe(true);
    expect(isDeliveryProof({ captureMoment: null, stage: 'DELIVERED' })).toBe(true);
    expect(isDeliveryProof({ captureMoment: 'PICKUP', stage: 'CAPTURED' })).toBe(false);
    expect(isDeliveryProof({ captureMoment: 'TERMINAL_ARRIVAL', stage: 'CAPTURED' })).toBe(false);
    expect(isDeliveryProof({ captureMoment: null, stage: 'ISSUED' })).toBe(false);
  });
});

describe('hasBlockingFlag', () => {
  it('detects block severity only', () => {
    expect(hasBlockingFlag(['ORDER_UNMATCHED'])).toBe(true);
    expect(hasBlockingFlag(['LOW_CONFIDENCE', 'QUALITY_OVERRIDE'])).toBe(false);
    expect(hasBlockingFlag([])).toBe(false);
  });
});

describe('derivePodStatus', () => {
  it('is NONE without records', () => {
    expect(derivePodStatus([])).toBe('NONE');
  });
  it('is CAPTURED for a delivery proof in review', () => {
    expect(derivePodStatus([rec()])).toBe('CAPTURED');
  });
  it('is CAPTURED for a proof still being read', () => {
    expect(derivePodStatus([rec({ reviewStatus: 'PROCESSING', pipelineState: 'READING' })])).toBe('CAPTURED');
  });
  it('is APPROVED for an approved delivery proof without a blocking flag', () => {
    expect(derivePodStatus([rec({ reviewStatus: 'APPROVED' })])).toBe('APPROVED');
    expect(derivePodStatus([rec({ reviewStatus: 'APPROVED', flagCodes: ['LOW_CONFIDENCE'] })])).toBe('APPROVED');
  });
  it('stays CAPTURED when an approved proof still carries a block flag', () => {
    expect(derivePodStatus([rec({ reviewStatus: 'APPROVED', flagCodes: ['POD_INCOMPLETE'] })])).toBe('CAPTURED');
  });
  it('does not count a rejected proof', () => {
    expect(derivePodStatus([rec({ reviewStatus: 'REJECTED' })])).toBe('NONE');
  });
  it('is never changed by a pickup record in any state', () => {
    for (const reviewStatus of ['NONE', 'PROCESSING', 'NEEDS_REVIEW', 'APPROVED', 'REJECTED'] as const) {
      expect(derivePodStatus([rec({ captureMoment: 'PICKUP', reviewStatus })])).toBe('NONE');
      expect(derivePodStatus([rec(), rec({ captureMoment: 'PICKUP', reviewStatus })])).toBe('CAPTURED');
    }
  });
  it('counts a DELIVERED digital record as a delivery proof', () => {
    expect(derivePodStatus([rec({ captureMoment: null, stage: 'DELIVERED', reviewStatus: 'APPROVED' })])).toBe(
      'APPROVED',
    );
  });
  it('the best record wins', () => {
    const approved = rec({ reviewStatus: 'APPROVED' });
    const captured = rec();
    const rejected = rec({ reviewStatus: 'REJECTED' });
    expect(derivePodStatus([captured, approved])).toBe('APPROVED');
    expect(derivePodStatus([rejected, captured])).toBe('CAPTURED');
    expect(derivePodStatus([rejected, rejected])).toBe('NONE');
  });
});
