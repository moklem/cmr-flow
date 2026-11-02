import { canonicalJson, sha256Hex } from './canonical';
import type { EventHashInput } from './types';

export const GENESIS = 'GENESIS';

// Millisecond ISO-8601 in UTC. The DB stores microseconds, JS Dates milliseconds, so the
// application generates `at`, hashes this exact string and stores the same value (D-13).
const AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function hashEvent(input: EventHashInput): { canonical: string; hash: string } {
  if (!AT_PATTERN.test(input.at)) {
    throw new Error(`audit event "at" must be a millisecond UTC ISO string, got "${input.at}"`);
  }
  const canonical = canonicalJson(input);
  return { canonical, hash: sha256Hex(canonical) };
}
