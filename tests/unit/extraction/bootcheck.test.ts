import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkModel, parseCheckArgs, type JsonFetcher } from '@/lib/extraction/bootcheck';

const load = (name: string): unknown =>
  JSON.parse(readFileSync(`tests/fixtures/openrouter/${name}.json`, 'utf8')) as unknown;

function fetcher(endpoints: string): JsonFetcher {
  return async (url) => (url.endsWith('/endpoints') ? load(endpoints) : load('models'));
}

describe('checkModel', () => {
  it('rejects an unknown slug', async () => {
    await expect(checkModel('vendor/nope', 'auto', { fetchJson: fetcher('endpoints-forced') })).rejects.toThrow(
      'Unknown OpenRouter slug',
    );
  });

  it('rejects a model without image input', async () => {
    await expect(checkModel('vendor/text-only', 'auto', { fetchJson: fetcher('endpoints-forced') })).rejects.toThrow(
      /image/,
    );
  });

  it('rejects a model without tool support', async () => {
    await expect(
      checkModel('vendor/vision-no-tools', 'auto', { fetchJson: fetcher('endpoints-forced') }),
    ).rejects.toThrow(/tool/);
  });

  it('forced mode needs an endpoint that supports the function tool_choice', async () => {
    await expect(
      checkModel('vendor/vision-auto', 'forced', { fetchJson: fetcher('endpoints-auto-only') }),
    ).rejects.toThrow(/tool_choice=function/);
    const ok = await checkModel('vendor/vision-forced', 'forced', { fetchJson: fetcher('endpoints-forced') });
    expect(ok.ok).toBe(true);
    expect(ok.table).toHaveLength(2);
  });

  it('auto mode passes when an endpoint supports auto', async () => {
    const ok = await checkModel('vendor/vision-auto', 'auto', { fetchJson: fetcher('endpoints-auto-only') });
    expect(ok.ok).toBe(true);
    expect(ok.warnings).toEqual([]);
  });

  it('rejects aliases', async () => {
    await expect(
      checkModel('~vendor/vision-forced', 'auto', { fetchJson: fetcher('endpoints-forced') }),
    ).rejects.toThrow(/alias/);
    await expect(
      checkModel('vendor/vision-latest', 'auto', { fetchJson: fetcher('endpoints-forced') }),
    ).rejects.toThrow(/alias/);
  });

  it('warns about an expiring model', async () => {
    const r = await checkModel('vendor/vision-sunset', 'auto', { fetchJson: fetcher('endpoints-auto-only') });
    expect(r.warnings.join(' ')).toContain('2026-12-31');
  });

  it('warns loudly for a free-tier slug with data_collection deny, not with allow or unset', async () => {
    const f = fetcher('endpoints-auto-only');
    const slug = 'vendor/vision-free:free';
    const deny = await checkModel(slug, 'auto', { fetchJson: f, dataCollectionSetting: 'deny' });
    expect(deny.warnings.join(' ')).toContain('OPENROUTER_DATA_COLLECTION');
    const allow = await checkModel(slug, 'auto', { fetchJson: f, dataCollectionSetting: 'allow' });
    expect(allow.warnings.join(' ')).not.toContain('OPENROUTER_DATA_COLLECTION');
    const unset = await checkModel(slug, 'auto', { fetchJson: f });
    expect(unset.warnings.join(' ')).not.toContain('OPENROUTER_DATA_COLLECTION');
  });
});

describe('checkModel details', () => {
  const model = (over: Record<string, unknown>) => ({
    id: 'vendor/detail',
    architecture: { input_modalities: ['text', 'image'] },
    supported_parameters: ['tools', 'tool_choice'],
    expiration_date: null,
    ...over,
  });
  const endpoints = {
    data: {
      endpoints: [
        { provider_name: 'ProviderA', tag: 'providera/fp8', supports_tool_choice: { auto: true } },
        { provider_name: 'ProviderA', tag: 'providera/bf16', supports_tool_choice: { auto: true } },
        { provider_name: 'ProviderB', tag: 'providerb', supports_tool_choice: { auto: true } },
      ],
    },
  };
  const fetchWith = (m: Record<string, unknown>): JsonFetcher => async (url) =>
    url.endsWith('/endpoints') ? endpoints : { data: [m] };
  const now = new Date('2026-11-17T12:00:00Z');

  it('reports context length, max completion tokens, reasoning support and distinct provider names', async () => {
    const r = await checkModel('vendor/detail', 'auto', {
      fetchJson: fetchWith(
        model({
          context_length: 262144,
          top_provider: { max_completion_tokens: 32768 },
          supported_parameters: ['tools', 'tool_choice', 'reasoning'],
        }),
      ),
      now,
    });
    expect(r.contextLength).toBe(262144);
    expect(r.maxCompletionTokens).toBe(32768);
    expect(r.supportsReasoning).toBe(true);
    expect(r.providers).toEqual(['ProviderA', 'ProviderB']);
  });

  it('reports unknown numbers as null and no reasoning support without the parameter', async () => {
    const r = await checkModel('vendor/detail', 'auto', { fetchJson: fetchWith(model({})), now });
    expect(r.contextLength).toBeNull();
    expect(r.maxCompletionTokens).toBeNull();
    expect(r.supportsReasoning).toBe(false);
  });

  it('warns specially when the model expires within 14 days, not when it is further away', async () => {
    const soon = await checkModel('vendor/detail', 'auto', {
      fetchJson: fetchWith(model({ expiration_date: '2026-11-30' })),
      now,
    });
    expect(soon.warnings.join(' ')).toContain('within 14 days');
    const later = await checkModel('vendor/detail', 'auto', {
      fetchJson: fetchWith(model({ expiration_date: '2026-12-31' })),
      now,
    });
    expect(later.warnings.join(' ')).toContain('2026-12-31');
    expect(later.warnings.join(' ')).not.toContain('within 14 days');
  });
});

describe('parseCheckArgs', () => {
  it('reads --model, --tool-choice and --ping', () => {
    expect(parseCheckArgs(['--model', 'vendor/x:free', '--tool-choice', 'forced', '--ping'])).toEqual({
      model: 'vendor/x:free',
      toolChoice: 'forced',
      ping: true,
    });
  });

  it('makes no ping by default', () => {
    expect(parseCheckArgs([]).ping).toBe(false);
    expect(parseCheckArgs(['--model', 'a/b']).ping).toBe(false);
  });

  it('rejects bad input', () => {
    expect(() => parseCheckArgs(['--model'])).toThrow(/slug/);
    expect(() => parseCheckArgs(['--tool-choice', 'maybe'])).toThrow(/forced or auto/);
    expect(() => parseCheckArgs(['--nope'])).toThrow(/Unknown argument/);
  });
});
