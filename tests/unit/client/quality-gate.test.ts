import { describe, expect, it } from 'vitest';
import { gateReducer, type GateState } from '@/lib/client/quality-gate';
import type { QualityReason } from '@/lib/client/quality';

const closed: GateState = { step: 'closed' };
const reasons: QualityReason[] = ['blurry', 'dark'];

describe('gateReducer (FR-B-06, strict two-step override)', () => {
  it('a failed check opens the first step and carries the reasons in order', () => {
    expect(gateReducer(closed, { type: 'failed', reasons })).toEqual({ step: 'failed', reasons });
  });

  it('retake and cancel (Escape) from the first step close the gate without keeping the page', () => {
    const failed = gateReducer(closed, { type: 'failed', reasons });
    expect(gateReducer(failed, { type: 'retake' })).toEqual(closed);
    expect(gateReducer(failed, { type: 'cancel' })).toEqual(closed);
  });

  it('send anyway only leads to the second step, the page is not kept yet', () => {
    const failed = gateReducer(closed, { type: 'failed', reasons });
    expect(gateReducer(failed, { type: 'sendAnyway' })).toEqual({ step: 'confirmKeep', reasons });
  });

  it('keep is only accepted from the second step', () => {
    const failed = gateReducer(closed, { type: 'failed', reasons });
    expect(gateReducer(failed, { type: 'keep' })).toBe(failed);
    const confirm = gateReducer(failed, { type: 'sendAnyway' });
    expect(gateReducer(confirm, { type: 'keep' })).toEqual({ step: 'kept', reasons });
  });

  it('retake and cancel from the second step close the gate without keeping the page', () => {
    const confirm: GateState = { step: 'confirmKeep', reasons };
    expect(gateReducer(confirm, { type: 'retake' })).toEqual(closed);
    expect(gateReducer(confirm, { type: 'cancel' })).toEqual(closed);
  });

  it('ignores keep and sendAnyway when closed', () => {
    expect(gateReducer(closed, { type: 'keep' })).toBe(closed);
    expect(gateReducer(closed, { type: 'sendAnyway' })).toBe(closed);
  });

  it('a kept state is final until the gate is reset by a new failed check or retake', () => {
    const kept: GateState = { step: 'kept', reasons };
    expect(gateReducer(kept, { type: 'sendAnyway' })).toBe(kept);
    expect(gateReducer(kept, { type: 'retake' })).toEqual(closed);
  });
});
