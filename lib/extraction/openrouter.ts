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

export type ReasoningSetting = 'off' | 'low' | 'medium' | 'high';

export type RequestConfig = {
  model: string;
  toolChoice: 'forced' | 'auto';
  dataCollection: 'allow' | 'deny';
  orderRefPattern: string;
  /** Sent only when set: with require_parameters a model without reasoning would have no endpoint. */
  reasoning?: ReasoningSetting;
};

export function configFromEnv(): RequestConfig {
  const model = env.EXTRACTION_MODEL;
  if (!model) throw new Error('EXTRACTION_MODEL is required when EXTRACTION_MODE=live');
  return {
    model,
    toolChoice: env.EXTRACTION_TOOL_CHOICE,
    dataCollection: resolveDataCollection(model, env.OPENROUTER_DATA_COLLECTION),
    orderRefPattern: env.DSV_ORDER_REF_REGEX,
    reasoning: env.EXTRACTION_REASONING,
  };
}

/** The `reasoning` request parameter for a setting; undefined means the key is left out. */
export function reasoningParam(setting?: ReasoningSetting): { effort: string } | { enabled: false } | undefined {
  if (!setting) return undefined;
  return setting === 'off' ? { enabled: false } : { effort: setting };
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
    ...(config.reasoning ? { reasoning: reasoningParam(config.reasoning) } : {}),
  };
}

function usageOf(raw: unknown): ExtractionUsage | null {
  const u = (raw as { usage?: ExtractionUsage | null } | null)?.usage;
  return u && typeof u === 'object' ? u : null;
}

const DEBUG_MAX = 300;

/**
 * Debug-only detail of an HTTP error: the upstream error message and provider name, truncated.
 * Never the request, never the rest of the body. Only read when EXTRACTION_DEBUG_ERRORS is true
 * (invented fixtures only; the body of a real document request may echo content).
 */
async function debugDetail(res: Response): Promise<{ upstreamMessage?: string; upstreamProvider?: string }> {
  try {
    const body = (await res.json()) as {
      error?: { message?: unknown; metadata?: { provider_name?: unknown } };
    } | null;
    const message = body?.error?.message;
    const provider = body?.error?.metadata?.provider_name;
    return {
      ...(typeof message === 'string' ? { upstreamMessage: message.slice(0, DEBUG_MAX) } : {}),
      ...(typeof provider === 'string' ? { upstreamProvider: provider.slice(0, DEBUG_MAX) } : {}),
    };
  } catch {
    return {};
  }
}

function parseRetryAfter(value: string | null): number | undefined {
  if (value === null) return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.ceil(n) : undefined;
}

/** Test seams: everything defaults to the environment and the global fetch. */
export type OpenRouterClientOptions = {
  fetchFn?: typeof fetch;
  apiKey?: string;
  timeoutMs?: number;
  debugErrors?: boolean;
  config?: RequestConfig;
};

export class OpenRouterClient implements ExtractionClient {
  readonly mode = 'live' as const;

  constructor(private readonly opts: OpenRouterClientOptions = {}) {}

  async extract(req: ExtractionRequest): Promise<ExtractionResponse> {
    const apiKey = this.opts.apiKey ?? env.OPENROUTER_API_KEY;
    if (!apiKey) throw new ExtractionTransportError('OPENROUTER_API_KEY is not set', undefined, { kind: 'network' });
    const config = this.opts.config ?? configFromEnv();
    const body = buildRequestBody(req, config);
    const doFetch = this.opts.fetchFn ?? fetch;

    const timeout = AbortSignal.timeout(this.opts.timeoutMs ?? env.EXTRACTION_TIMEOUT_MS);
    const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;

    const started = Date.now();
    let res: Response;
    try {
      res = await doFetch(ENDPOINT, {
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
      const name = err instanceof Error ? err.name : 'error';
      const kind = name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network';
      throw new ExtractionTransportError(`OpenRouter request failed: ${name}`, undefined, { kind });
    }
    const latencyMs = Date.now() - started;

    if (!res.ok) {
      // The body may echo prompt data: by default only the status is logged (T-03-18).
      const retryAfterHeader = res.headers.get('retry-after');
      const extra: Record<string, unknown> = {};
      if (res.status === 429) {
        extra.rateLimitRemaining = res.headers.get('x-ratelimit-remaining');
        extra.retryAfter = retryAfterHeader;
      }
      if (this.opts.debugErrors ?? env.EXTRACTION_DEBUG_ERRORS) Object.assign(extra, await debugDetail(res));
      log.warn({ cmrId: req.cmrId, status: res.status, latencyMs, ...extra }, 'openrouter http error');
      throw new ExtractionTransportError(`OpenRouter answered HTTP ${res.status}`, res.status, {
        retryAfterSeconds: res.status === 429 ? parseRetryAfter(retryAfterHeader) : undefined,
      });
    }

    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      throw new ExtractionTransportError('OpenRouter answered with a body that is not JSON', undefined, {
        kind: 'server',
      });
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
