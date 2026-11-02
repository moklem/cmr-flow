import { BOX24_KEY_PATHS, KEY_FIELD_PATHS } from '@/lib/cmr/fields';

/**
 * The key fields the phone shows on the confirm screen (FR-B-17). Box 24 only exists for a
 * delivery capture. Server and screen use this one list: tapping Confirm is the user's review of
 * exactly these fields (it lifts LOW_CONFIDENCE for them without rewriting any confidence).
 */
export function confirmPaths(moment: 'DELIVERY_POD' | 'PICKUP' | 'TERMINAL_ARRIVAL' | null): string[] {
  const delivery = moment === 'DELIVERY_POD';
  return KEY_FIELD_PATHS.filter((p) => delivery || !BOX24_KEY_PATHS.has(p));
}
