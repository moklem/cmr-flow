import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '@/lib/env';
import type { ExtractionClient, ExtractionRequest, ExtractionResponse } from '@/lib/extraction/client';
import { resolveDateTokens } from '@/lib/extraction/dates';
import { TOOL_NAME } from '@/lib/extraction/prompt';

// Mock mode (D-05, FND-09): returns an OpenRouter-shaped chat completion built from
// fixtures/cmr-images/<stem>.expected.json, so the very same parser runs in mock and live mode.

export const FIXTURE_DIR = path.join(process.cwd(), 'fixtures', 'cmr-images');
/**
 * Pitch scenarios (MOCK_FORCE_SCENARIO) live apart from the eval fixtures: they name a real company, so
 * they must never be picked up by `pnpm eval:extract`, which sends fixture images to a (free) model.
 */
export const PITCH_FIXTURE_DIR = path.join(process.cwd(), 'fixtures', 'pitch');
export const GENERIC_SCENARIO = 'generic';

/** Scenario names come from the client, so they may only be plain stems (no path characters). */
const SCENARIO_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/;

export function stemOf(fileName: string | undefined): string | undefined {
  if (!fileName) return undefined;
  const base = fileName.split(/[\\/]/).pop() ?? '';
  const stem = base.replace(/\.[A-Za-z0-9]{1,5}$/, '').toLowerCase();
  return SCENARIO_RE.test(stem) ? stem : undefined;
}

async function readJson(file: string): Promise<unknown | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as unknown;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

/** Explicit scenario, else the stem of the first page's file name, else generic; unknown becomes generic. */
export async function resolveScenario(req: Pick<ExtractionRequest, 'scenario' | 'pages'>): Promise<string> {
  const candidates = [req.scenario?.toLowerCase(), stemOf(req.pages[0]?.fileName)];
  for (const c of candidates) {
    if (!c || !SCENARIO_RE.test(c)) continue;
    if ((await readJson(path.join(FIXTURE_DIR, `${c}.mock.json`))) !== null) return c;
    if ((await readJson(path.join(FIXTURE_DIR, `${c}.expected.json`))) !== null) return c;
  }
  return GENERIC_SCENARIO;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason as Error);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(signal.reason as Error);
      },
      { once: true },
    );
  });
}

export function completionFromWire(wire: unknown, stem: string): Record<string, unknown> {
  return {
    id: `mock-${randomUUID()}`,
    model: `mock/${stem}`,
    provider: 'mock',
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [
            { id: 'call_mock', type: 'function', function: { name: TOOL_NAME, arguments: JSON.stringify(wire) } },
          ],
        },
      },
    ],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}

export class MockExtractionClient implements ExtractionClient {
  readonly mode = 'mock' as const;

  async extract(req: ExtractionRequest): Promise<ExtractionResponse> {
    const started = Date.now();
    // MOCK_FORCE_SCENARIO (pitch): the same prepared record for every upload, whatever the image shows.
    // The fixture must exist; a typo fails loudly below instead of silently falling back to "generic".
    const stem = env.MOCK_FORCE_SCENARIO ?? (await resolveScenario(req));
    await sleep(env.MOCK_LATENCY_MS, req.signal);

    const dirs = env.MOCK_FORCE_SCENARIO ? [PITCH_FIXTURE_DIR, FIXTURE_DIR] : [FIXTURE_DIR];
    const find = async (suffix: string): Promise<unknown | null> => {
      for (const dir of dirs) {
        const found = await readJson(path.join(dir, `${stem}.${suffix}.json`));
        if (found !== null) return found;
      }
      return null;
    };
    const verbatim = await find('mock');
    let raw: unknown;
    if (verbatim !== null) {
      raw = verbatim;
    } else {
      const expected = (await find('expected')) as {
        wire: unknown;
      } | null;
      if (!expected) throw new Error(`mock fixture for scenario "${stem}" is missing`);
      raw = completionFromWire(resolveDateTokens(expected.wire, req.now), stem);
    }
    const model = (raw as { model?: unknown }).model;
    return {
      raw,
      model: typeof model === 'string' ? model : `mock/${stem}`,
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      latencyMs: Date.now() - started,
      provider: 'mock',
    };
  }
}
