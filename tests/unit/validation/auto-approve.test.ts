import { describe, expect, it } from 'vitest';
import {
  AUTO_APPROVE_HARD_STOPS,
  AUTO_APPROVE_MIN_MATCH_DEFAULT,
  decideAutoApproval,
  hardStopsIn,
  matchConfidence,
  type AutoApprovalInput,
} from '@/lib/validation/auto-approve';
import { autoApprovalViolation } from '@/lib/cmr/auto-approve-guard';
import { FLAG_SEVERITY, type FlagCode } from '@/lib/validation/types';

// SPEC 24.15: automatic approval at match confidence >= 0.80 unless a hard-stop flag is set.

const matched = (score: number): AutoApprovalInput['match'] => ({ status: 'MATCHED', score, orderId: 'ord-1' });
const base = (over: Partial<AutoApprovalInput> = {}): AutoApprovalInput => ({
  match: matched(0.9),
  basis: 'document',
  flagCodes: [],
  threshold: 0.8,
  ...over,
});

describe('decideAutoApproval threshold', () => {
  it('the default threshold is 0.80', () => {
    expect(AUTO_APPROVE_MIN_MATCH_DEFAULT).toBe(0.8);
  });

  it('approves at exactly 0.80 and above', () => {
    expect(decideAutoApproval(base({ match: matched(0.8) })).approve).toBe(true);
    expect(decideAutoApproval(base({ match: matched(0.95) })).approve).toBe(true);
    expect(decideAutoApproval(base({ match: matched(1) })).approve).toBe(true);
  });

  it('does not approve at 0.79', () => {
    const d = decideAutoApproval(base({ match: matched(0.79) }));
    expect(d.approve).toBe(false);
    expect(d.reason).toBe('below_threshold');
    expect(d.confidence).toBe(0.79);
  });

  it('a value above 1 switches automatic approval off, even for a perfect match', () => {
    const d = decideAutoApproval(base({ match: matched(1), threshold: 2 }));
    expect(d).toMatchObject({ approve: false, reason: 'disabled' });
  });

  it('a lower configured threshold is honoured', () => {
    expect(decideAutoApproval(base({ match: matched(0.6), threshold: 0.6 })).approve).toBe(true);
    expect(decideAutoApproval(base({ match: matched(0.59), threshold: 0.6 })).approve).toBe(false);
  });
});

describe('match confidence', () => {
  it('is the score of a match to one order, and 0 otherwise', () => {
    expect(matchConfidence(matched(0.87))).toBe(0.87);
    expect(matchConfidence({ status: 'SUGGESTED', score: 0.7, orderId: null })).toBe(0);
    expect(matchConfidence({ status: 'UNMATCHED', score: 0.3, orderId: null })).toBe(0);
    expect(matchConfidence({ status: 'MATCHED', score: 1, orderId: null })).toBe(0);
  });

  it('a suggestion or no match never approves, whatever the score', () => {
    expect(decideAutoApproval(base({ match: { status: 'SUGGESTED', score: 0.99, orderId: null } })).approve).toBe(false);
    expect(decideAutoApproval(base({ match: { status: 'UNMATCHED', score: 0, orderId: null } })).reason).toBe('not_matched');
  });

  it('an order link made by a clerk or by an arrival QR code never approves', () => {
    expect(decideAutoApproval(base({ basis: 'clerk', match: matched(1) })).reason).toBe('not_document_match');
    expect(decideAutoApproval(base({ basis: 'arrival', match: matched(1) })).reason).toBe('not_document_match');
  });
});

describe('hard stops', () => {
  it('are the block flags plus DATA_MISMATCH, DUPLICATE_SUSPECTED and RESERVATIONS_DELIVERY', () => {
    const block = (Object.keys(FLAG_SEVERITY) as FlagCode[]).filter((c) => FLAG_SEVERITY[c] === 'block');
    expect([...AUTO_APPROVE_HARD_STOPS].sort()).toEqual(
      [...block, 'DATA_MISMATCH', 'DUPLICATE_SUSPECTED', 'RESERVATIONS_DELIVERY'].sort(),
    );
  });

  for (const code of [
    'POD_INCOMPLETE',
    'EXTRACTION_FAILED',
    'NOT_A_CMR',
    'DUPLICATE_SUSPECTED',
    'DATA_MISMATCH',
    'RESERVATIONS_DELIVERY',
    'ORDER_UNMATCHED',
  ] as const) {
    it(`${code} blocks automatic approval even at confidence 1`, () => {
      const d = decideAutoApproval(base({ match: matched(1), flagCodes: [code] }));
      expect(d.approve).toBe(false);
      expect(d.reason).toBe('hard_stop');
      expect(d.blockedBy).toEqual([code]);
    });
  }

  for (const code of ['LOW_CONFIDENCE', 'RESERVATIONS_LOADING', 'QUALITY_OVERRIDE', 'EXTRACTION_PARTIAL'] as const) {
    it(`${code} alone does not block`, () => {
      expect(decideAutoApproval(base({ flagCodes: [code] })).approve).toBe(true);
    });
  }

  it('hardStopsIn ignores unknown codes and repeats', () => {
    expect(hardStopsIn(['X', 'DATA_MISMATCH', 'DATA_MISMATCH', 'LOW_CONFIDENCE'])).toEqual(['DATA_MISMATCH']);
  });
});

describe('kernel guard autoApprovalViolation', () => {
  const good = () => ({
    events: [{ type: 'approved', payload: { by: 'system' } as unknown, asSystem: true as const }],
    projection: {
      reviewStatus: 'APPROVED' as const,
      decidedBy: 'system' as const,
      matchStatus: 'MATCHED' as const,
      matchScore: 0.9,
      orderId: 'ord-1' as string | null,
      flagCodes: ['LOW_CONFIDENCE'],
    },
    webhooks: [{ event: 'cmr.approved', data: {} }],
    autoApproval: { rule: 'match_confidence' as const, matchScore: 0.9, threshold: 0.8 },
  });
  const system = { kind: 'system' } as const;
  const processing = { reviewStatus: 'PROCESSING' };

  it('allows a plan that follows the rule', () => {
    expect(autoApprovalViolation(good(), system, processing, 0.8)).toBeNull();
  });

  it('refuses without a claim, for another actor, or for a record that is not being read', () => {
    const { autoApproval, ...noClaim } = good();
    void autoApproval;
    expect(autoApprovalViolation(noClaim, system, processing, 0.8)).toMatch(/no automatic approval claim/);
    expect(autoApprovalViolation(good(), { kind: 'field_user' }, processing, 0.8)).toMatch(/system actor/);
    expect(autoApprovalViolation(good(), system, { reviewStatus: 'NEEDS_REVIEW' }, 0.8)).toMatch(/first reading/);
  });

  it('refuses a score below the threshold, a hard stop, or a claim that is not the projection', () => {
    const low = good();
    low.projection.matchScore = 0.79;
    low.autoApproval.matchScore = 0.79;
    expect(autoApprovalViolation(low, system, processing, 0.8)).toMatch(/below_threshold/);

    const stop = good();
    stop.projection.flagCodes = ['POD_INCOMPLETE'];
    expect(autoApprovalViolation(stop, system, processing, 0.8)).toMatch(/hard_stop/);

    const lie = good();
    lie.autoApproval.matchScore = 1;
    expect(autoApprovalViolation(lie, system, processing, 0.8)).toMatch(/projection score/);

    expect(autoApprovalViolation(good(), system, processing, 2)).toMatch(/configured/);
  });

  it('refuses an approval that is not recorded as the system or has two approved events', () => {
    const notSystem = good();
    notSystem.events = [{ type: 'approved', payload: { by: 'office' }, asSystem: true }];
    expect(autoApprovalViolation(notSystem, system, processing, 0.8)).toMatch(/as the system/);
    const twice = good();
    twice.events = [...twice.events, ...twice.events];
    expect(autoApprovalViolation(twice, system, processing, 0.8)).toMatch(/exactly one/);
  });
});
