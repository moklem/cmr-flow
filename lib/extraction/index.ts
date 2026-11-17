import { env } from '@/lib/env';
import type { ExtractionClient, ExtractionMode } from '@/lib/extraction/client';
import { MockExtractionClient } from '@/lib/extraction/mock';
import { OpenRouterClient } from '@/lib/extraction/openrouter';
import { FallbackExtractionClient, ReplayExtractionClient } from '@/lib/extraction/replay';

export function getExtractionClient(): ExtractionClient {
  switch (env.EXTRACTION_MODE) {
    case 'mock':
      return new MockExtractionClient();
    case 'replay':
      return new ReplayExtractionClient();
    case 'live': {
      const live = new OpenRouterClient();
      return env.EXTRACTION_FALLBACK === 'replay' ? new FallbackExtractionClient(live, new ReplayExtractionClient()) : live;
    }
  }
}

/**
 * A mock scenario is only meaningful in mock mode (D-05). In live and replay mode a client-supplied
 * scenario must neither be stored nor used (T-01-32, T-01-37, T-03-29). The mode is a parameter so tests
 * can cover every branch without mutating the process environment.
 */
export function acceptMockScenario(requested: string | undefined, mode: ExtractionMode = env.EXTRACTION_MODE) {
  return mode === 'mock' ? requested : undefined;
}

/** The scenario stored on a record, honoured only in mock mode. */
export function scenarioFor(
  record: { meta: unknown },
  mode: ExtractionMode = env.EXTRACTION_MODE,
): string | undefined {
  if (mode === 'mock') {
    const s = (record.meta as { mockScenario?: unknown } | null)?.mockScenario;
    return typeof s === 'string' && s.length > 0 ? s : undefined;
  }
  return undefined;
}
