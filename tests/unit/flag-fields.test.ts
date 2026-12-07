import { describe, expect, it } from 'vitest';
import { lookupDef } from '@/lib/cmr/fields';
import { flagFieldPaths } from '@/lib/validation/flag-fields';
import { FLAG_SEVERITY, type FlagCode } from '@/lib/validation/types';

describe('flagFieldPaths', () => {
  it('shows the reservation text next to a reservation flag', () => {
    expect(flagFieldPaths({ code: 'RESERVATIONS_DELIVERY', field: 'consigneeReceipt.reservationsPresent' })).toContain(
      'consigneeReceipt.reservationsText',
    );
    expect(flagFieldPaths({ code: 'RESERVATIONS_LOADING', field: 'carrierReservations.present' })).toContain(
      'carrierReservations.text',
    );
  });

  it('takes the named field of a mismatch and every shaky field of low confidence', () => {
    expect(
      flagFieldPaths({ code: 'DATA_MISMATCH', field: 'goods.weightTotalKg', params: { field: 'goods.weightTotalKg' } }),
    ).toEqual(['goods.weightTotalKg']);
    expect(
      flagFieldPaths({ code: 'LOW_CONFIDENCE', field: 'consignee.name', params: { fields: 'consignee.name, goods[0].packages', count: 2 } }),
    ).toEqual(['consignee.name', 'goods[0].packages']);
  });

  it('is empty for flags about the whole document', () => {
    for (const code of ['DUPLICATE_SUSPECTED', 'QUALITY_OVERRIDE', 'EXTRACTION_FAILED', 'EXTRACTION_PARTIAL', 'NOT_A_CMR']) {
      expect(flagFieldPaths({ code }), code).toEqual([]);
    }
  });

  it('only returns paths the field registry knows', () => {
    for (const code of Object.keys(FLAG_SEVERITY) as FlagCode[]) {
      for (const path of flagFieldPaths({ code })) expect(lookupDef(path), path).toBeDefined();
    }
  });
});
