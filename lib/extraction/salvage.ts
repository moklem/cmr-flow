import type { CmrFields } from '@/lib/cmr/schema';

// Pure (no db imports). A partial (salvaged) extraction may have lost context, so every leaf
// confidence is capped; together with the EXTRACTION_PARTIAL flag from plan 01-08 such a version
// is always flagged and needs a close look in the back office (D-04).

export const PARTIAL_CONFIDENCE_CAP = 0.5;

function isLeaf(v: unknown): v is { value: unknown; confidence: number; source: unknown } {
  return (
    typeof v === 'object' &&
    v !== null &&
    'value' in v &&
    'confidence' in v &&
    'source' in v &&
    typeof (v as { confidence: unknown }).confidence === 'number'
  );
}

function walk(node: unknown, max: number): unknown {
  if (isLeaf(node)) return { ...node, confidence: Math.min(node.confidence, max) };
  if (Array.isArray(node)) return node.map((n) => walk(n, max));
  if (node !== null && typeof node === 'object') {
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v, max)]));
  }
  return node;
}

/** A copy of `data` in which every field leaf has confidence <= max. Values and sources are unchanged. */
export function capConfidences(data: CmrFields, max: number): CmrFields {
  return walk(data, max) as CmrFields;
}
