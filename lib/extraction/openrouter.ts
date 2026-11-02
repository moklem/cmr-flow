import { env } from '@/lib/env';
import { log } from '@/lib/log';
import {
  ExtractionTransportError,
  type ExtractionClient,
  type ExtractionRequest,
  type ExtractionResponse,
  type ExtractionUsage,
} from '@/lib/extraction/client';
import { TOOL_NAME, buildMessages } from '@/lib/extraction/prompt';
import { wireJsonSchema } from '@/lib/cmr/wire';

// Server-only module: it reads OPENROUTER_API_KEY and is never imported from client components.
const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const TIMEOUT_MS = 60_000;

/** OpenRouter's convention for free-tier endpoints: a suffix after the model name. */
const FREE_TIER_SUFFIX = ':' + 'free';

export function isFreeTierSlug(slug: string): boolean {
  return slug.endsWith(FREE_TIER_SUFFIX);
}

/**
 * provider.data_collection. An explicit setting always wins. Unset means allow for free-tier
 * slugs (free endpoints are usually excluded by 'deny', which would leave no eligible endpoint
 * for the model the user chose, D-01) and deny otherwise. 'allow' means the provider may log or
 * train on prompts, so only invented fixtures may be sent (D-03).
 */
export function resolveDataCollection(slug: string, setting?: 'allow' | 'deny'): 'allow' | 'deny' {
  if (setting) return setting;
  return isFreeTierSlug(slug) ? 'allow' : 'deny';
}

export type RequestConfig = {
  model: string;
  toolChoice: 'forced' | 'auto';
  dataCollection: 'allow' | 'deny';
  orderRefPattern: string;
};

export function configFromEnv(): RequestConfig {
  const model = env.EXTRACTION_MODEL;
  if (!model) throw new Error('EXTRACTION_MODEL is required when EXTRACTION_MODE=live');
  return {
    model,
    toolChoice: env.EXTRACTION_TOOL_CHOICE,
    dataCollection: resolveDataCollection(model, env.OPENROUTER_DATA_COLLECTION),
    orderRefPattern: env.DSV_ORDER_REF_REGEX,
  };
}

/** Pure request builder (unit-tested). The tool is non-strict on purpose (D-02, Stop-Ship 3). */
export function buildRequestBody(req: Pick<ExtractionRequest, 'pages'>, config: RequestConfig) {
  const forced = config.toolChoice === 'forced';
  return {
    model: config.model,
    messages: buildMessages(req.pages, {
      orderRefPattern: config.orderRefPattern,
      forceInstruction: !forced,
    }),
    tools: [
      {
        type: 'function' as const,
        function: {
          name: TOOL_NAME,
          description: 'Submit the fields read from the CMR document.',
          parameters: wireJsonSchema(),
        },
      },
    ],
    tool_choice: forced ? { type: 'function' as const, function: { name: TOOL_NAME } } : ('auto' as const),
    temperature: 0,
    max_tokens: 16000,
    provider: { data_collection: config.dataCollection, require_parameters: true },
  };
}

function usageOf(raw: unknown): ExtractionUsage | null {
  const u = (raw as { usage?: ExtractionUsage | null } | null)?.usage;
  return u && typeof u === 'object' ? u : null;
}

export class OpenRouterClient implements ExtractionClient {
  readonly mode = 'live' as const;

  async extract(req: ExtractionRequest): Promise<ExtractionResponse> {
    const apiKey = env.OPENROUTER_API_KEY;
    if (!apiKey) throw new ExtractionTransportError('OPENROUTER_API_KEY is not set');
    const config = configFromEnv();
    const body = buildRequestBody(req, config);

    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;

    const started = Date.now();
    let res: Response;
    try {
      res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'X-Title': 'CMR Flow prototype',
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      throw new ExtractionTransportError(
        `OpenRouter request failed: ${err instanceof Error ? err.name : 'error'}`,
      );
    }
    const latencyMs = Date.now() - started;

    if (!res.ok) {
      // The body may echo prompt data; log the status only.
      log.warn({ cmrId: req.cmrId, status: res.status, latencyMs }, 'openrouter http error');
      throw new ExtractionTransportError(`OpenRouter answered HTTP ${res.status}`, res.status);
    }

    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      throw new ExtractionTransportError('OpenRouter answered with a body that is not JSON');
    }
    const obj = (raw ?? {}) as { model?: unknown; provider?: unknown };
    return {
      raw,
      model: typeof obj.model === 'string' ? obj.model : config.model,
      usage: usageOf(raw),
      latencyMs,
      provider: typeof obj.provider === 'string' ? obj.provider : null,
    };
  }
}
