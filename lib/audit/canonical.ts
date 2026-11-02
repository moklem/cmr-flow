import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';
import type { JsonValue } from './types';

/**
 * Normalize to plain JSON: drops undefined keys, turns Date into ISO strings, throws on BigInt.
 * Everything that is hashed or stored in jsonb goes through this first.
 */
export function toPlainJson<T>(v: T): JsonValue {
  return JSON.parse(JSON.stringify(v)) as JsonValue;
}

/** RFC 8785 canonical JSON (FR-T-01). */
export function canonicalJson(v: unknown): string {
  const out = canonicalize(toPlainJson(v));
  if (out === undefined) throw new Error('value cannot be canonicalized');
  return out;
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

export function dataHash(data: unknown): string {
  return sha256Hex(canonicalJson(data));
}
