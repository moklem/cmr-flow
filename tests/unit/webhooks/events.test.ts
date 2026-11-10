import { describe, expect, it, vi } from 'vitest';
import {
  EVENT_TYPES,
  FIRING_EVENT_TYPES,
  RESERVED_EVENT_TYPES,
  buildEventBase,
  isEventType,
  type EventBaseInput,
} from '@/lib/webhooks/events';
import { enqueueDeliveries, notifyDeliveries } from '@/lib/webhooks/enqueue';

const record: EventBaseInput['record'] = {
  id: 'c1',
  publicId: 'CMR-ABC123',
  reviewStatus: 'APPROVED',
  stage: 'CAPTURED',
  orderId: 'o1',
  origin: 'PAPER',
  captureMoment: 'DELIVERY_POD',
  pipelineState: 'DONE',
  flagCodes: ['LOW_CONFIDENCE'],
  headSeq: 7,
  headHash: 'abc',
};

describe('event catalogue', () => {
  it('lists six firing and two reserved events', () => {
    expect(FIRING_EVENT_TYPES).toEqual([
      'cmr.captured',
      'cmr.extracted',
      'cmr.needs_review',
      'cmr.flagged',
      'cmr.approved',
      'cmr.rejected',
    ]);
    expect(RESERVED_EVENT_TYPES).toEqual(['cmr.issued', 'cmr.delivered']);
    expect(EVENT_TYPES).toHaveLength(8);
    expect(isEventType('cmr.issued')).toBe(true);
    expect(isEventType('cmr.nope')).toBe(false);
  });
});

describe('buildEventBase (T-02-08 allow-list)', () => {
  const KEYS = [
    'captureMoment',
    'cmrId',
    'dsvOrderId',
    'flagCodes',
    'headHash',
    'headSeq',
    'orderId',
    'origin',
    'podComplete',
    'podStatus',
    'publicId',
    'reviewStatus',
    'stage',
  ];

  it('returns exactly the 13 allowed keys', () => {
    const base = buildEventBase({ record, order: { dsvOrderId: 'DSV-1', podStatus: 'APPROVED' } });
    expect(Object.keys(base).sort()).toEqual(KEYS);
    expect(base).toMatchObject({
      cmrId: 'c1',
      dsvOrderId: 'DSV-1',
      podStatus: 'APPROVED',
      podComplete: true,
      headSeq: 7,
    });
  });

  it('does not leak extra record fields', () => {
    const leaky = { ...record, meta: { name: 'x' }, extraction: {}, statusToken: 't' } as EventBaseInput['record'];
    expect(Object.keys(buildEventBase({ record: leaky, order: null })).sort()).toEqual(KEYS);
  });

  it('uses null orderId, dsvOrderId and podStatus without an order', () => {
    const base = buildEventBase({ record: { ...record, orderId: null }, order: null });
    expect(base.orderId).toBeNull();
    expect(base.dsvOrderId).toBeNull();
    expect(base.podStatus).toBeNull();
  });

  it('podComplete is false for POD_INCOMPLETE and for a pickup', () => {
    expect(buildEventBase({ record: { ...record, flagCodes: ['POD_INCOMPLETE'] }, order: null }).podComplete).toBe(false);
    expect(buildEventBase({ record: { ...record, captureMoment: 'PICKUP' }, order: null }).podComplete).toBe(false);
  });
});

describe('enqueue helpers', () => {
  it('enqueues attempt 1 with retryLimit 0 per id', async () => {
    const send = vi.fn().mockResolvedValue('job');
    await enqueueDeliveries(['d1', 'd2'], send);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith('webhook', { deliveryId: 'd1', attempt: 1 }, { retryLimit: 0 });
  });

  it('notifyDeliveries never throws and skips an empty list', async () => {
    const send = vi.fn().mockRejectedValue(new Error('boss down'));
    await expect(notifyDeliveries(['d1'], send)).resolves.toBeUndefined();
    const idle = vi.fn();
    await notifyDeliveries([], idle);
    expect(idle).not.toHaveBeenCalled();
  });
});
