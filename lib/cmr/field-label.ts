import { toRegistryPath } from './fields';

// Human label for a field path via the `fields` message namespace. Pure: the translator is passed
// in, so the same helper serves server components (getTranslations) and client components.

export type LabelTranslator = {
  (key: string): string;
  has(key: string): boolean;
};

/**
 * `goods[0].packages` -> "Goods line 1: Number of packages"; `consignee.name` -> "Consignee name".
 * An unknown path falls back to the raw path, so a label never disappears silently.
 */
export function fieldLabel(path: string, t: LabelTranslator, goodsLine: (n: number) => string): string {
  const key = toRegistryPath(path).replace(/\[\]/g, '');
  const base = t.has(key) ? t(key) : path;
  const line = /^goods\[(\d+)\]/.exec(path);
  return line ? `${goodsLine(Number(line[1]) + 1)}: ${base}` : base;
}
