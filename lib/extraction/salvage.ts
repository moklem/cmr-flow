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

/** First balanced `{...}` in `text` that parses as a JSON object (string and escape aware), or null. */
function firstJsonObject(text: string): Record<string, unknown> | null {
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          try {
            const value = JSON.parse(text.slice(start, i + 1)) as unknown;
            if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
              return value as Record<string, unknown>;
            }
          } catch {
            // not JSON: try the next opening brace
          }
          break;
        }
      }
    }
  }
  return null;
}

/**
 * Some free models answer in message content instead of a tool call. The JSON object is taken from
 * a fenced block when there is one, else from the whole text (prose around it is ignored). The
 * caller validates it per key exactly like tool arguments (RESEARCH row 3, T-03-19).
 */
export function extractJsonFromContent(content: unknown): Record<string, unknown> | null {
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    text = content
      .map((p) => (typeof p === 'object' && p !== null && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : ''))
      .join('\n');
  }
  if (text.trim() === '') return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced?.[1]) {
    const inFence = firstJsonObject(fenced[1]);
    if (inFence) return inFence;
  }
  return firstJsonObject(text);
}
