import { describe, expect, it } from 'vitest';
import { archiveWire, captureInstant, imageStemFor } from '@/lib/demo/seed-archive';
import { ARCHIVE_ENTRIES, ARCHIVE_ORDER_PREFIX } from '@/prisma/seed-data/archive-records';

// Pitch archive (SPEC 24.17): invented, varied data; the wire follows the entry and its deviation.

const NOW = new Date('2026-12-05T12:00:00.000Z');

describe('pitch archive data', () => {
  it('has sixteen entries with unique orders, plates and consignees, all invented ("Test" names)', () => {
    expect(ARCHIVE_ENTRIES).toHaveLength(16);
    const refs = ARCHIVE_ENTRIES.map((e) => e.order.dsvOrderId);
    expect(new Set(refs).size).toBe(16);
    expect(refs.every((r) => r.startsWith(ARCHIVE_ORDER_PREFIX))).toBe(true);
    expect(new Set(ARCHIVE_ENTRIES.map((e) => e.order.tractorPlate)).size).toBe(16);
    expect(new Set(ARCHIVE_ENTRIES.map((e) => e.order.consignee.name)).size).toBe(16);
    for (const e of ARCHIVE_ENTRIES) {
      for (const party of [e.order.sender, e.order.consignee, e.order.carrier]) expect(party.name).toMatch(/\bTest\b/);
    }
  });

  it('spreads the captures over the four weeks before the seed run, oldest first', () => {
    const times = ARCHIVE_ENTRIES.map((e) => captureInstant(e, NOW).getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(times.every((t) => t < NOW.getTime() && t > NOW.getTime() - 28 * 86_400_000)).toBe(true);
    expect(captureInstant({ daysAgo: 2, at: '10:31' }, NOW).toISOString()).toBe('2026-12-03T10:31:00.000Z');
  });
});

describe('archiveWire', () => {
  const byRef = (n: string) => ARCHIVE_ENTRIES.find((e) => e.order.dsvOrderId.endsWith(n))!;

  it('prints the order data on a clean delivery: reference, consignee, weight, signed box 24', () => {
    const e = byRef('01');
    const at = captureInstant(e, NOW);
    const w = archiveWire(e, at);
    expect(w.dsvOrderRef).toEqual({ v: e.order.dsvOrderId, c: 0.93 });
    expect(w.consigneeName).toEqual({ v: e.order.consignee.name, c: 0.95 });
    expect((w.goods as { grossWeightKg: number }[])[0]!.grossWeightKg).toBe(e.order.goods[0]!.grossWeightKg);
    expect(w.consigneeSignaturePresent).toEqual({ v: true, c: 0.9 });
    expect(w.consigneeReceiptDate).toEqual({ v: at.toISOString().slice(0, 10), c: 0.9 });
    expect(w.takingOverDate).toBe(new Date(at.getTime() - e.transitDays * 86_400_000).toISOString().slice(0, 10));
  });

  it('applies the deviations: misread weight, misread reference, unsigned box 24, reservations', () => {
    expect((archiveWire(byRef('08'), NOW).goods as { grossWeightKg: number }[])[0]!.grossWeightKg).toBe(7480);
    expect(archiveWire(byRef('09'), NOW).dsvOrderRef).toEqual({ v: 'DSV-RD-2026-1002O9', c: 0.93 });
    const unsigned = archiveWire(byRef('06'), NOW);
    expect(unsigned.consigneeSignaturePresent).toEqual({ v: false, c: 0.9 });
    expect(unsigned.consigneeStampPresent).toEqual({ v: false, c: 0.88 });
    expect(unsigned.consigneeReceiptDate).toBeNull();
    expect(archiveWire(byRef('11'), NOW).consigneeReservationsPresent).toEqual({ v: true, c: 0.9 });
    expect(archiveWire(byRef('16'), NOW).carrierReservationsPresent).toEqual({ v: true, c: 0.9 });
  });

  it('leaves box 24 empty on a pickup capture', () => {
    const w = archiveWire(byRef('05'), NOW);
    expect(w.consigneeReceiptPlace).toBeNull();
    expect(w.consigneeReceiptDate).toBeNull();
    expect(w.consigneeArrivalTime).toBeNull();
  });
});

describe('imageStemFor', () => {
  it('picks a fitting generic fixture image', () => {
    const stems = ARCHIVE_ENTRIES.map((e, i) => imageStemFor(e, i));
    expect(stems[4]).toBe('pickup-loading-res-100005');
    expect(stems[5]).toBe('pod-unsigned-100004');
    expect(stems[2]).toBe('pod-reservations-100008');
    expect(new Set(stems)).toEqual(
      new Set(['pod-clean-100002', 'pod-legacy-100003', 'pod-unsigned-100004', 'pod-reservations-100008', 'pickup-loading-res-100005']),
    );
  });
});
