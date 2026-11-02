import { FIELD_REGISTRY, getAtPath, isFieldShape, listLeaves } from '@/lib/cmr/fields';
import type { CmrFields, Field } from '@/lib/cmr/schema';
import { parseEuropeanNumber } from './numbers';
import type { Issue } from './types';

// FR-B-13 field rules. Pure and deterministic: time is injected, nothing is read from the
// environment, and the valid ISO country codes are injected too (rules are data, principle 4).
// The rules only ever lower confidence or correct a number from its verbatim text. They never
// set a value that was null (principle 3: never invent a value).

export const PLATE_PATTERN = /^[A-Z0-9 -]{4,12}$/;
export const DATE_WINDOW = { pastDays: 120, futureDays: 7 } as const;
export const MAX_WEIGHT_KG = 44000;
export const LOW_CONFIDENCE_CAP = 0.3;

export type ValidateOptions = {
  /** Injected clock; the date window is relative to `captureDate`, `now` is the fallback. */
  now: Date;
  /** When the photo was taken / the record was captured. */
  captureDate: Date;
  /**
   * Valid ISO 3166-1 alpha-2 codes, supplied by the caller (from the Natural Earth data, see
   * lib/data/loaders.ts). When omitted only the shape /^[A-Z]{2}$/ is checked.
   */
  isoCountries?: ReadonlySet<string>;
};

const DAY_MS = 86_400_000;

function dayNumber(isoDate: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const check = new Date(t);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return Math.round(t / DAY_MS);
}

function utcDayOf(d: Date): number {
  return Math.floor(d.getTime() / DAY_MS);
}

export function validateFields(
  data: CmrFields,
  opts: ValidateOptions,
): { data: CmrFields; issues: Issue[] } {
  const next = structuredClone(data);
  const issues: Issue[] = [];
  const reference = Number.isNaN(opts.captureDate.getTime()) ? opts.now : opts.captureDate;
  const today = utcDayOf(reference);

  const flag = (path: string, code: string, message: string) => {
    issues.push({ path, code, message });
    const leaf = getAtPath(next, path);
    // A value a human typed or confirmed keeps its confidence; the issue is still reported.
    if (isFieldShape(leaf) && leaf.source !== 'user' && leaf.source !== 'office') {
      leaf.confidence = Math.min(leaf.confidence, LOW_CONFIDENCE_CAP);
    }
  };

  const leaves = listLeaves(next);

  for (const { path, registryPath, field } of leaves) {
    const value = field.value;
    if (value === null) continue;
    const type = FIELD_REGISTRY.find((d) => d.path === registryPath)?.type;

    if (type === 'date' && typeof value === 'string') {
      const day = dayNumber(value);
      if (day === null) {
        flag(path, 'DATE_INVALID', `${path} is not a valid date`);
      } else {
        const diff = day - today;
        if (diff < -DATE_WINDOW.pastDays || diff > DATE_WINDOW.futureDays) {
          flag(path, 'DATE_IMPLAUSIBLE', `${path} (${value}) is outside -${DATE_WINDOW.pastDays}..+${DATE_WINDOW.futureDays} days of capture`);
        }
      }
    } else if (type === 'country' && typeof value === 'string') {
      const ok = opts.isoCountries ? opts.isoCountries.has(value) : /^[A-Z]{2}$/.test(value);
      if (!ok) flag(path, 'COUNTRY_INVALID', `${path} (${value}) is not a valid ISO 3166-1 alpha-2 code`);
    } else if (type === 'plate' && typeof value === 'string') {
      // Case is tolerated (a model may emit "hh-ts 1002"); the value itself is not changed.
      if (!PLATE_PATTERN.test(value.trim().toUpperCase())) {
        flag(path, 'PLATE_INVALID', `${path} (${value}) does not look like a licence plate`);
      }
    }
  }

  // receipt must not be before pickup
  const pickup = next.takingOver.date.value;
  const receipt = next.consigneeReceipt.date.value;
  if (pickup !== null && receipt !== null) {
    const a = dayNumber(pickup);
    const b = dayNumber(receipt);
    if (a !== null && b !== null && b < a) {
      flag('consigneeReceipt.date', 'RECEIPT_BEFORE_PICKUP', 'Receipt date is before the taking-over date');
    }
  }

  // goods: weight (re-parsed from the verbatim text first) and packages
  next.goods.forEach((line, i) => {
    const kgPath = `goods[${i}].grossWeightKg`;
    const kg: Field<number> = line.grossWeightKg;
    const text = line.grossWeightText.value;
    // A weight a human typed or confirmed is never replaced by the printed text (it would undo the edit).
    const human = kg.source === 'user' || kg.source === 'office';
    if (kg.value !== null && text !== null && !human) {
      const parsed = parseEuropeanNumber(text);
      if (parsed !== null && Math.abs(parsed - kg.value) > 1e-6) {
        issues.push({
          path: kgPath,
          code: 'WEIGHT_REPARSED',
          message: `Weight corrected from the printed text "${text}": ${kg.value} to ${parsed}`,
        });
        kg.value = parsed;
      }
    }
    if (kg.value !== null && (kg.value <= 0 || kg.value >= MAX_WEIGHT_KG)) {
      flag(kgPath, 'WEIGHT_IMPLAUSIBLE', `${kgPath} (${kg.value}) must be > 0 and < ${MAX_WEIGHT_KG} kg`);
    }

    const pkgPath = `goods[${i}].packages`;
    const pk = line.packages.value;
    if (pk !== null && (!Number.isInteger(pk) || pk <= 0)) {
      flag(pkgPath, 'PACKAGES_INVALID', `${pkgPath} (${pk}) must be a positive whole number`);
    }
  });

  return { data: next, issues };
}
