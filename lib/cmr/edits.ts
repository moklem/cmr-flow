import { getAtPath, isFieldShape, lookupDef, type FieldDef } from './fields';
import { emptyGoodsLine, type CmrFields, type Field } from './schema';

// Human edits (FR-O-03 office detail; the phone confirm screen was retired on 2026-11-03): the edited leaf gets the new
// value, confidence 1.0 and source 'user' or 'office'. Pure: returns a new object.

export type Edit = { path: string; value: unknown };

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function validDate(s: string): boolean {
  const m = DATE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Format check only. Plausibility (date windows, weight limits) is the rule engine's job. */
function valueFits(def: FieldDef, value: unknown): boolean {
  if (value === null) return true; // clearing a field is allowed
  switch (def.type) {
    case 'string':
    case 'plate':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'int':
      return typeof value === 'number' && Number.isInteger(value);
    case 'date':
      return typeof value === 'string' && validDate(value);
    case 'time':
      return typeof value === 'string' && TIME.test(value);
    case 'country':
      return typeof value === 'string' && /^[A-Z]{2}$/.test(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'enum':
      return typeof value === 'string' && (def.options ?? []).includes(value);
    case 'list':
      return Array.isArray(value) && value.every((v) => typeof v === 'string');
  }
}

function edited(value: unknown, source: 'user' | 'office'): Field<unknown> {
  return { value, confidence: 1, source };
}

/**
 * Goods totals are derived (sum of the lines). Rule for editing them:
 * - exactly one goods line: the edit sets that line's packages / grossWeightKg directly;
 * - no line yet: an empty line is created first, then set as above;
 * - several lines: the edit is stored as an `override` on the first line and wins over the sum.
 * Editing a single goods line afterwards drops the matching override, so the edit stays visible.
 */
function applyTotal(
  next: CmrFields,
  path: 'goods.packagesTotal' | 'goods.weightTotalKg',
  value: unknown,
  source: 'user' | 'office',
): void {
  const leafName = path === 'goods.packagesTotal' ? 'packages' : 'grossWeightKg';
  const overrideName = path === 'goods.packagesTotal' ? 'packagesTotal' : 'weightTotalKg';
  if (next.goods.length === 0) next.goods.push(emptyGoodsLine());
  const first = next.goods[0];
  if (!first) return;
  if (next.goods.length === 1) {
    first[leafName] = edited(value, source) as Field<number>;
    if (first.override) delete first.override[overrideName];
  } else {
    first.override = { ...first.override, [overrideName]: edited(value, source) as Field<number> };
  }
}

export function applyEdits(
  data: CmrFields,
  edits: readonly Edit[],
  source: 'user' | 'office',
): CmrFields {
  const next = structuredClone(data);
  for (const { path, value } of edits) {
    const def = lookupDef(path);
    if (!def) throw new Error(`Unknown field path: ${path}`);
    if (!def.editable) throw new Error(`Field is not editable: ${path}`);
    if (!valueFits(def, value)) throw new Error(`Value does not fit ${path} (${def.type})`);

    if (def.virtual) {
      applyTotal(next, path as 'goods.packagesTotal' | 'goods.weightTotalKg', value, source);
      continue;
    }
    const target = getAtPath(next, path);
    if (!isFieldShape(target)) throw new Error(`No such field in this record: ${path}`);
    target.value = value;
    target.confidence = 1;
    target.source = source;

    const line = /^goods\[(\d+)\]\.(packages|grossWeightKg)$/.exec(path);
    if (line) {
      const first = next.goods[0];
      const key = line[2] === 'packages' ? 'packagesTotal' : 'weightTotalKg';
      if (first?.override) delete first.override[key];
    }
  }
  return next;
}
