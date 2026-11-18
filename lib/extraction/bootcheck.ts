import { isFreeTierSlug, resolveDataCollection } from '@/lib/extraction/openrouter';

const BASE = 'https://openrouter.ai/api/v1';

type ModelsResponse = {
  data: {
    id: string;
    architecture?: { input_modalities?: string[] };
    supported_parameters?: string[];
    expiration_date?: string | null;
    context_length?: number | null;
    top_provider?: { max_completion_tokens?: number | null; context_length?: number | null } | null;
  }[];
};

type EndpointsResponse = {
  data: {
    endpoints: {
      provider_name?: string;
      tag?: string;
      supports_tool_choice?: { none?: boolean; auto?: boolean; required?: boolean; function?: boolean };
    }[];
  };
};

export type CheckResult = {
  ok: boolean;
  warnings: string[];
  contextLength: number | null;
  maxCompletionTokens: number | null;
  /** true when `reasoning` is in the model's supported_parameters (EXTRACTION_REASONING can be used). */
  supportsReasoning: boolean;
  providers: string[];
  table: { provider: string; none: boolean; auto: boolean; required: boolean; function: boolean }[];
};

export type JsonFetcher = (url: string) => Promise<unknown>;

export async function defaultFetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`GET ${url} answered HTTP ${res.status}`);
  return res.json();
}

const EXPIRY_WARN_MS = 14 * 86_400_000;

const numOrNull = (v: number | null | undefined) => (typeof v === 'number' ? v : null);

/**
 * Boot-time check of the user's model choice (D-01, D-02). Throws when the slug cannot work.
 * Nothing about a specific model is hard-coded; every statement comes from OpenRouter's catalogue.
 */
export async function checkModel(
  slug: string,
  mode: 'forced' | 'auto',
  opts: { fetchJson?: JsonFetcher; dataCollectionSetting?: 'allow' | 'deny'; now?: Date } = {},
): Promise<CheckResult> {
  const fetchJson = opts.fetchJson ?? defaultFetchJson;
  const warnings: string[] = [];

  if (slug.startsWith('~') || /-latest$/.test(slug)) {
    throw new Error(
      `Model alias "${slug}" is not allowed: it silently moves to a new model and breaks eval reproducibility. Use an explicit slug.`,
    );
  }

  const models = (await fetchJson(`${BASE}/models`)) as ModelsResponse;
  const model = models.data.find((m) => m.id === slug);
  if (!model) throw new Error(`Unknown OpenRouter slug ${slug}`);
  if (!model.architecture?.input_modalities?.includes('image')) {
    throw new Error(`Model ${slug} has no image input`);
  }
  if (!model.supported_parameters?.includes('tools')) {
    throw new Error(`Model ${slug} has no tool support`);
  }
  if (model.expiration_date) {
    warnings.push(`Model ${slug} expires on ${model.expiration_date}`);
    const left = Date.parse(model.expiration_date) - (opts.now ?? new Date()).getTime();
    if (!Number.isNaN(left) && left <= EXPIRY_WARN_MS) {
      warnings.push(`Model ${slug} expires within 14 days (${model.expiration_date}): pick another slug before the demo.`);
    }
  }

  const eps = (await fetchJson(`${BASE}/models/${slug}/endpoints`)) as EndpointsResponse;
  const endpoints = eps.data.endpoints ?? [];
  const table = endpoints.map((e) => ({
    provider: e.tag ?? e.provider_name ?? 'unknown',
    none: e.supports_tool_choice?.none === true,
    auto: e.supports_tool_choice?.auto === true,
    required: e.supports_tool_choice?.required === true,
    function: e.supports_tool_choice?.function === true,
  }));
  const supported = table.some((e) => (mode === 'forced' ? e.function : e.auto));
  if (!supported) {
    throw new Error(
      `No endpoint of ${slug} supports tool_choice=${mode === 'forced' ? 'function' : 'auto'}` +
        (mode === 'forced' ? ' (try EXTRACTION_TOOL_CHOICE=auto)' : ''),
    );
  }

  if (isFreeTierSlug(slug) && resolveDataCollection(slug, opts.dataCollectionSetting) === 'deny') {
    warnings.push(
      'OPENROUTER_DATA_COLLECTION=deny with a free-tier slug: OpenRouter will likely find no eligible endpoint (404). Set OPENROUTER_DATA_COLLECTION=allow and send only invented fixtures (D-03).',
    );
  }

  return {
    ok: true,
    warnings,
    contextLength: numOrNull(model.context_length ?? model.top_provider?.context_length),
    maxCompletionTokens: numOrNull(model.top_provider?.max_completion_tokens),
    supportsReasoning: model.supported_parameters.includes('reasoning'),
    providers: [...new Set(endpoints.map((e) => e.provider_name ?? e.tag ?? 'unknown'))],
    table,
  };
}

export type CheckArgs = { model?: string; toolChoice?: 'forced' | 'auto'; ping: boolean; /** Ignore the daily ledger margin for the ping (plan 03-09). */ force?: boolean };

/** Tiny argv parser for scripts/check-model.ts (no dependency). Throws a readable message on bad input. */
export function parseCheckArgs(argv: string[]): CheckArgs {
  const out: CheckArgs = { ping: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--ping') out.ping = true;
    else if (arg === '--force') out.force = true;
    else if (arg === '--model') {
      i += 1;
      const v = argv[i];
      if (!v || v.startsWith('--')) throw new Error('--model needs a slug');
      out.model = v;
    } else if (arg === '--tool-choice') {
      i += 1;
      const v = argv[i];
      if (v !== 'forced' && v !== 'auto') throw new Error('--tool-choice must be forced or auto');
      out.toolChoice = v;
    } else {
      throw new Error(`Unknown argument ${arg}. Usage: check-model [--model <slug>] [--tool-choice forced|auto] [--ping [--force]]`);
    }
  }
  return out;
}
