import { FIELD_REGISTRY, listLeaves, toRegistryPath } from './fields';
import type { CmrFields, Field, FieldSource } from './schema';

// Field-level difference between two versions of the same record (FR-O-03 Versions tab).
// Pure: no database, no generated-client imports. Works on concrete leaf paths such as
// `goods[0].packages`, so a changed goods line is reported with its index.

export type DiffKind = 'value' | 'confidence';

export type DiffEntry = {
  /** `value`: the stored value changed. `confidence`: only confidence and/or source changed. */
  kind: DiffKind;
  path: string;
  before: unknown;
  after: unknown;
  beforeSource: FieldSource;
  afterSource: FieldSource;
  beforeConfidence: number;
  afterConfidence: number;
};

const ABSENT: Field<unknown> = { value: null, confidence: 0, source: 'absent' };

/** Goods totals typed over several lines live in `goods[0].override`; listLeaves skips them. */
const OVERRIDE_PATHS = [
  ['goods.packagesTotal', 'packagesTotal'],
  ['goods.weightTotalKg', 'weightTotalKg'],
] as const;

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function collect(data: CmrFields): Map<string, Field<unknown>> {
  const out = new Map<string, Field<unknown>>();
  for (const l of listLeaves(data)) out.set(l.path, l.field);
  const override = data.goods[0]?.override;
  for (const [path, key] of OVERRIDE_PATHS) {
    const f = override?.[key];
    if (f) out.set(path, f as Field<unknown>);
  }
  return out;
}

const ORDER = new Map<string, number>(FIELD_REGISTRY.map((d, i) => [d.path, i]));

function rank(path: string): number {
  return ORDER.get(toRegistryPath(path)) ?? FIELD_REGISTRY.length;
}

/**
 * Leaves whose value changed (kind `value`) and leaves whose confidence or source changed with the
 * same value (kind `confidence`). Identical data gives []. A leaf that exists on one side only
 * (a goods line added or removed) is compared with an absent leaf (null, confidence 0).
 */
export function versionDiff(prev: CmrFields, next: CmrFields): DiffEntry[] {
  const a = collect(prev);
  const b = collect(next);
  const paths = [...new Set([...b.keys(), ...a.keys()])];
  const out: DiffEntry[] = [];
  for (const path of paths) {
    const before = a.get(path) ?? ABSENT;
    const after = b.get(path) ?? ABSENT;
    const valueChanged = !sameValue(before.value, after.value);
    const metaChanged = Math.abs(before.confidence - after.confidence) > 1e-9 || before.source !== after.source;
    if (!valueChanged && !metaChanged) continue;
    out.push({
      kind: valueChanged ? 'value' : 'confidence',
      path,
      before: before.value,
      after: after.value,
      beforeSource: before.source,
      afterSource: after.source,
      beforeConfidence: before.confidence,
      afterConfidence: after.confidence,
    });
  }
  // Stable, reading order: registry order first, then the goods line index, then the path.
  return out.sort(
    (x, y) =>
      rank(x.path) - rank(y.path) || lineOf(x.path) - lineOf(y.path) || x.path.localeCompare(y.path),
  );
}

/** Goods line index of a concrete path, -1 for paths outside the goods lines. */
export function lineOf(path: string): number {
  const m = /^goods\[(\d+)\]/.exec(path);
  return m ? Number(m[1]) : -1;
}
