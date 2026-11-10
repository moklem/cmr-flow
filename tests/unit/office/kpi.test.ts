import { describe, expect, it } from 'vitest';
import { berlinDayStart, medianMinutes } from '@/lib/office/kpi';

describe('berlinDayStart (D-17)', () => {
  it('returns the previous UTC evening for a Berlin winter day', () => {
    expect(berlinDayStart(new Date('2026-11-10T00:30:00Z')).toISOString()).toBe('2026-11-09T23:00:00.000Z');
  });

  it('is correct on the spring DST day (2026-03-29, 23 h day)', () => {
    expect(berlinDayStart(new Date('2026-03-29T12:00:00Z')).toISOString()).toBe('2026-03-28T23:00:00.000Z');
  });

  it('is correct on the autumn DST day (2026-10-25, 25 h day)', () => {
    expect(berlinDayStart(new Date('2026-10-25T12:00:00Z')).toISOString()).toBe('2026-10-24T22:00:00.000Z');
  });

  it('uses the summer offset in July', () => {
    expect(berlinDayStart(new Date('2026-07-01T10:00:00Z')).toISOString()).toBe('2026-06-30T22:00:00.000Z');
  });
});

const at = (min: number) => new Date(Date.UTC(2026, 10, 10, 8, min));

describe('medianMinutes', () => {
  it('is null for no rows', () => {
    expect(medianMinutes([])).toBeNull();
  });

  it('returns the minutes of a single row', () => {
    expect(medianMinutes([{ capturedAt: at(0), decidedAt: at(7) }])).toBe(7);
  });

  it('takes the middle value for an odd count regardless of input order', () => {
    const rows = [
      { capturedAt: at(0), decidedAt: at(30) },
      { capturedAt: at(0), decidedAt: at(2) },
      { capturedAt: at(0), decidedAt: at(10) },
    ];
    expect(medianMinutes(rows)).toBe(10);
  });

  it('averages the two middle values for an even count', () => {
    const rows = [
      { capturedAt: at(0), decidedAt: at(2) },
      { capturedAt: at(0), decidedAt: at(4) },
      { capturedAt: at(0), decidedAt: at(10) },
      { capturedAt: at(0), decidedAt: at(100) },
    ];
    expect(medianMinutes(rows)).toBe(7);
  });
});
