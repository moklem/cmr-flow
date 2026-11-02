import { isFreeTierSlug, resolveDataCollection } from '@/lib/extraction/openrouter';

const BASE = 'https://openrouter.ai/api/v1';

type ModelsResponse = {
  data: {
    id: string;
    architecture?: { input_modalities?: string[] };
    supported_parameters?: string[];
    expiration_date?: string | null;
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
  table: { provider: string; none: boolean; auto: boolean; required: boolean; function: boolean }[];
};

export type JsonFetcher = (url: string) => Promise<unknown>;

export async function defaultFetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`GET ${url} answered HTTP ${res.status}`);
  return res.json();
}

/**
 * Boot-time check of the user's model choice (D-01, D-02). Throws when the slug cannot work.
 * Nothing about a specific model is hard-coded; every statement comes from OpenRouter's catalogue.
 */
export async function checkModel(
  slug: string,
  mode: 'forced' | 'auto',
  opts: { fetchJson?: JsonFetcher; dataCollectionSetting?: 'allow' | 'deny' } = {},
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
  if (model.expiration_date) warnings.push(`Model ${slug} expires on ${model.expiration_date}`);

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

  return { ok: true, warnings, table };
}
