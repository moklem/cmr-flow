import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkModel, type JsonFetcher } from '@/lib/extraction/bootcheck';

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
