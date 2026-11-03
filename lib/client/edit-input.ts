import type { FieldDef } from '@/lib/cmr/fields';

export type EditValue = string | number | boolean | null;

/**
 * Turns what was typed into the value the server expects, or `undefined` when it does not fit
 * the field type (the row then shows an error). An empty entry clears the field (null).
 * The server validates the same shape again (applyEdits); this only avoids a pointless round trip.
 */
export function parseNumberInput(raw: string, integer: boolean): number | undefined {
  const text = raw.trim().replace(/\s/g, '');
  if (!/^\d[\d.,]*$/.test(text)) return undefined;
  let normalized: string;
  if (text.includes(',')) {
    // "3.200,5" or "3,5": the comma is the decimal separator, dots group thousands.
    if ((text.match(/,/g) ?? []).length > 1) return undefined;
    normalized = text.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
    // "3.200" is read as three thousand two hundred (kg are typed in whole numbers on a CMR).
    normalized = text.replace(/\./g, '');
  } else {
    normalized = text;
  }
  const n = Number(normalized);
  if (!Number.isFinite(n)) return undefined;
  if (integer && !Number.isInteger(n)) return undefined;
  return n;
}

export function parseEditInput(type: FieldDef['type'], raw: string): EditValue | undefined {
  const text = raw.trim();
  if (text === '') return null;
  switch (type) {
    case 'int':
      return parseNumberInput(text, true);
    case 'number':
      return parseNumberInput(text, false);
    case 'country':
      return /^[A-Za-z]{2}$/.test(text) ? text.toUpperCase() : undefined;
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : undefined;
    case 'time':
      return /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : undefined;
    case 'string':
    case 'plate':
      return text;
    default:
      return undefined;
  }
}

/**
 * True when an edit would write back what is already stored. Such an "edit" is dropped on the
 * confirm screen so an untouched field keeps its extracted source and confidence (FR-B-17).
 * Nothing and an empty text are the same: both mean "no value".
 */
export function isSameValue(stored: EditValue, next: EditValue): boolean {
  const empty = (v: EditValue) => v === null || v === '';
  if (empty(stored) || empty(next)) return empty(stored) && empty(next);
  return stored === next;
}
