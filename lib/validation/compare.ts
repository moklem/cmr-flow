import type { KeyValues } from '@/lib/cmr/fields';
import { normalize, trigramSimilarity, withinTolerance, type OrderLike } from './match';
import type { Issue } from './types';

// FR-B-15: after a match the extracted key values are compared with the order. A value that is
// missing is not a mismatch here (the low-confidence path and the approval rule cover absence).

export const CONSIGNEE_SIMILARITY_MIN = 0.8;

export const COMPARE_PATHS = {
  consignee: 'consignee.name',
  city: 'delivery.place.city',
  packages: 'goods.packagesTotal',
  weight: 'goods.weightTotalKg',
} as const;

type CompareInput = Pick<KeyValues, 'consigneeName' | 'deliveryCity' | 'packagesTotal' | 'weightTotalKg'>;

export function compareWithOrder(kv: CompareInput, order: OrderLike): Issue[] {
  const issues: Issue[] = [];
  const add = (path: string, message: string) => issues.push({ path, code: 'DATA_MISMATCH', message });

  const name = kv.consigneeName.value;
  if (name !== null && order.consigneeName !== null) {
    const sim = trigramSimilarity(name, order.consigneeName);
    if (sim < CONSIGNEE_SIMILARITY_MIN) {
      add(COMPARE_PATHS.consignee, `Consignee "${name}" differs from the order ("${order.consigneeName}")`);
    }
  }

  const city = kv.deliveryCity.value;
  if (city !== null && order.deliveryCity !== null && normalize(city) !== normalize(order.deliveryCity)) {
    add(COMPARE_PATHS.city, `Delivery city "${city}" differs from the order ("${order.deliveryCity}")`);
  }

  const pk = kv.packagesTotal.value;
  if (pk !== null && order.packagesTotal !== null && pk !== order.packagesTotal) {
    add(COMPARE_PATHS.packages, `Packages ${pk} differ from the order (${order.packagesTotal})`);
  }

  const kg = kv.weightTotalKg.value;
  if (kg !== null && order.weightTotalKg !== null && !withinTolerance(kg, order.weightTotalKg)) {
    add(COMPARE_PATHS.weight, `Weight ${kg} kg differs from the order (${order.weightTotalKg} kg) by more than 5 %`);
  }

  return issues;
}
