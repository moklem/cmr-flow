import { env } from '@/lib/env';
import type { ExtractionClient } from '@/lib/extraction/client';
import { MockExtractionClient } from '@/lib/extraction/mock';
import { OpenRouterClient } from '@/lib/extraction/openrouter';

export function getExtractionClient(): ExtractionClient {
  return env.EXTRACTION_MODE === 'mock' ? new MockExtractionClient() : new OpenRouterClient();
}

/**
 * A mock scenario is only meaningful in mock mode (D-05). In live mode a client-supplied scenario
 * must neither be stored nor used (T-01-32, T-01-37). The mode is a parameter so tests can cover
 * both branches without mutating the process environment.
 */
export function acceptMockScenario(requested: string | undefined, mode: 'mock' | 'live' = env.EXTRACTION_MODE) {
  return mode === 'mock' ? requested : undefined;
}

/** The scenario stored on a record, honoured only in mock mode. */
export function scenarioFor(
  record: { meta: unknown },
  mode: 'mock' | 'live' = env.EXTRACTION_MODE,
): string | undefined {
  if (mode === 'mock') {
    const s = (record.meta as { mockScenario?: unknown } | null)?.mockScenario;
    return typeof s === 'string' && s.length > 0 ? s : undefined;
  }
  return undefined;
}
