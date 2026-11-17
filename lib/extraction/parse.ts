import { chatCompletionSchema } from '@/lib/extraction/client';
import { wireShape, type Wire } from '@/lib/cmr/wire';
import { extractJsonFromContent } from '@/lib/extraction/salvage';

// Pure lenient parser shared by the mock and the live client (no network, no db).
// Order (RESEARCH Pattern 4): tool_calls[0].function.arguments -> JSON.parse -> one-level repair
// of JSON-in-string values -> per-top-level-key safeParse -> keep valid keys, null the rest (D-04).

export type ParseResult = {
  status: 'ok' | 'partial' | 'retry';
  wire?: Wire;
  droppedKeys: string[];
  repairs: string[];
  reason?: string;
};

const retry = (reason: string): ParseResult => ({ status: 'retry', droppedKeys: [], repairs: [], reason });

function tryJson(s: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(s) as unknown };
  } catch {
    return { ok: false };
  }
}

export function parseCompletion(raw: unknown): ParseResult {
  const body = chatCompletionSchema.safeParse(raw);
  if (!body.success) return retry('response is not a chat completion');
  const completion = body.data;
  if (completion.error) return retry('provider returned an error object');

  const choice = completion.choices?.[0];
  if (!choice) return retry('no choices in the response');
  if (choice.finish_reason === 'length') return retry('output truncated (finish_reason length)');
  if (choice.finish_reason === 'error') return retry('provider finish_reason error');

  const call = choice.message?.tool_calls?.[0];
  if (!call) {
    // Free models often answer with the JSON in the message content instead of calling the tool.
    // Same per-key validation, but the result is always 'partial' so every confidence is capped.
    const fromContent = extractJsonFromContent(choice.message?.content);
    if (!fromContent) return retry('no tool call in the response');
    const result = fromObject(fromContent);
    if (result.status === 'retry') return result;
    if (Object.keys(result.wire ?? {}).length === 0) return retry('no tool call and no known key in the content');
    return { ...result, status: 'partial', repairs: [...result.repairs, 'content-json'] };
  }

  let args: unknown = call.function.arguments;
  if (typeof args === 'string') {
    const parsed = tryJson(args);
    if (!parsed.ok) return retry('tool call arguments are not valid JSON');
    args = parsed.value;
  }
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    return retry('tool call arguments are not a JSON object');
  }

  return fromObject(args as Record<string, unknown>);
}

/** Per-top-level-key validation shared by the tool-call and the content-JSON path. */
function fromObject(input: Record<string, unknown>): ParseResult {
  const wire: Record<string, unknown> = {};
  const droppedKeys: string[] = [];
  const repairs: string[] = [];
  let seen = 0;

  for (const [key, schema] of Object.entries(wireShape)) {
    if (!(key in input)) continue;
    const value = input[key];
    if (value === undefined) continue;
    seen += 1;
    const direct = schema.safeParse(value);
    if (direct.success) {
      wire[key] = direct.data;
      continue;
    }
    // One-level repair: some models serialize a nested object or array as a JSON string.
    if (typeof value === 'string') {
      const inner = tryJson(value);
      if (inner.ok && typeof inner.value === 'object' && inner.value !== null) {
        const repaired = schema.safeParse(inner.value);
        if (repaired.success) {
          wire[key] = repaired.data;
          repairs.push(key);
          continue;
        }
      }
    }
    wire[key] = null;
    droppedKeys.push(key);
  }

  if (seen > 0 && droppedKeys.length === seen) return retry('no usable key in the tool call');
  return {
    status: droppedKeys.length > 0 ? 'partial' : 'ok',
    wire: wire as Wire,
    droppedKeys,
    repairs,
  };
}
