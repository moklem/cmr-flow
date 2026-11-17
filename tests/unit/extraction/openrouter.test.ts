import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExtractionTransportError } from '@/lib/extraction/client';
import { TOOL_NAME } from '@/lib/extraction/prompt';
import { OpenRouterClient, buildRequestBody, resolveDataCollection } from '@/lib/extraction/openrouter';
import { log } from '@/lib/log';

const pages = [{ bytes: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), mime: 'image/jpeg' }];
const base = {
  model: 'vendor/vision-forced',
  dataCollection: 'deny' as const,
  orderRefPattern: 'DSV-RD-\\d{4}-\\d{6}',
};

describe('resolveDataCollection', () => {
  it('defaults to allow for free-tier slugs and deny otherwise', () => {
    expect(resolveDataCollection('vendor/model:free', undefined)).toBe('allow');
    expect(resolveDataCollection('vendor/model', undefined)).toBe('deny');
  });
  it('an explicit setting always wins', () => {
    expect(resolveDataCollection('vendor/model:free', 'deny')).toBe('deny');
    expect(resolveDataCollection('vendor/model', 'allow')).toBe('allow');
  });
});

describe('buildRequestBody', () => {
  it('sends a forced function tool_choice in forced mode', () => {
    const body = buildRequestBody({ pages }, { ...base, toolChoice: 'forced' });
    expect(body.tool_choice).toEqual({ type: 'function', function: { name: TOOL_NAME } });
    expect(body.model).toBe('vendor/vision-forced');
    expect(body.tools[0]?.function.name).toBe(TOOL_NAME);
    expect(body.temperature).toBe(0);
  });

  it('sends auto plus an explicit instruction in auto mode', () => {
    const body = buildRequestBody({ pages }, { ...base, toolChoice: 'auto' });
    expect(body.tool_choice).toBe('auto');
    const parts = body.messages[1]?.content as { type: string; text?: string }[];
    const text = parts.find((p) => p.type === 'text')?.text ?? '';
    expect(text).toContain(`You must call the tool ${TOOL_NAME} exactly once`);
  });

  it('puts images before the text and takes data_collection from the config', () => {
    const body = buildRequestBody({ pages }, { ...base, toolChoice: 'auto', dataCollection: 'allow' });
    const parts = body.messages[1]?.content as { type: string }[];
    expect(parts.map((p) => p.type)).toEqual(['image_url', 'text']);
    expect(body.provider.data_collection).toBe('allow');
    expect(body.provider.require_parameters).toBe(true);
  });

  it('uses a non-strict tool schema (D-02)', () => {
    const body = buildRequestBody({ pages }, { ...base, toolChoice: 'auto' });
    expect(JSON.stringify(body.tools)).not.toContain('"strict":true');
  });
});

describe('buildRequestBody reasoning', () => {
  it('leaves the reasoning key out when it is not configured', () => {
    const body = buildRequestBody({ pages }, { ...base, toolChoice: 'auto' });
    expect(body).not.toHaveProperty('reasoning');
  });

  it.each(['low', 'medium', 'high'] as const)('sends reasoning.effort %s', (effort) => {
    const body = buildRequestBody({ pages }, { ...base, toolChoice: 'auto', reasoning: effort });
    expect((body as { reasoning?: unknown }).reasoning).toEqual({ effort });
  });

  it('sends reasoning.enabled false for off', () => {
    const body = buildRequestBody({ pages }, { ...base, toolChoice: 'auto', reasoning: 'off' });
    expect((body as { reasoning?: unknown }).reasoning).toEqual({ enabled: false });
  });
});

describe('OpenRouterClient error classification', () => {
  const config = { ...base, toolChoice: 'auto' as const };
  const req = { cmrId: 'c1', pages, now: new Date('2026-11-17T10:00:00Z') };
  const SECRET_BODY = 'echo of the prompt: Wartha Hurtownia Test';
  const SECRET_KEY = 'sk-test-secret-key-123';

  const errorBody = JSON.stringify({
    error: { message: 'Provider returned error: ' + 'x'.repeat(400), metadata: { provider_name: 'ProviderA' } },
    prompt: SECRET_BODY,
  });
  const respond = (status: number, headers: Record<string, string> = {}) =>
    (async () => new Response(errorBody, { status, headers })) as unknown as typeof fetch;
  const throwing = (err: Error) =>
    (async () => {
      throw err;
    }) as unknown as typeof fetch;

  const client = (fetchFn: typeof fetch, extra: { debugErrors?: boolean; timeoutMs?: number } = {}) =>
    new OpenRouterClient({ fetchFn, apiKey: SECRET_KEY, config, timeoutMs: 5000, debugErrors: false, ...extra });

  const failure = async (c: OpenRouterClient) => {
    try {
      await c.extract(req);
    } catch (err) {
      return err as ExtractionTransportError;
    }
    throw new Error('expected a failure');
  };

  afterEach(() => vi.restoreAllMocks());

  it('classifies 429 as rate_limit and reads Retry-After when present', async () => {
    const withHeader = await failure(client(respond(429, { 'retry-after': '12' })));
    expect(withHeader).toBeInstanceOf(ExtractionTransportError);
    expect(withHeader.kind).toBe('rate_limit');
    expect(withHeader.status).toBe(429);
    expect(withHeader.retryAfterSeconds).toBe(12);

    const without = await failure(client(respond(429)));
    expect(without.kind).toBe('rate_limit');
    expect(without.retryAfterSeconds).toBeUndefined();
  });

  it('classifies 400 as bad_request, 5xx as server', async () => {
    expect((await failure(client(respond(400)))).kind).toBe('bad_request');
    expect((await failure(client(respond(503)))).kind).toBe('server');
  });

  it('classifies an abort or timeout as timeout and a fetch failure as network', async () => {
    const timeoutErr = Object.assign(new Error('t'), { name: 'TimeoutError' });
    const abortErr = Object.assign(new Error('a'), { name: 'AbortError' });
    expect((await failure(client(throwing(timeoutErr)))).kind).toBe('timeout');
    expect((await failure(client(throwing(abortErr)))).kind).toBe('timeout');
    expect((await failure(client(throwing(new TypeError('fetch failed'))))).kind).toBe('network');
  });

  it('honours the configured timeout: a hung fetch is aborted and reported as timeout', async () => {
    const hang = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      })) as unknown as typeof fetch;
    const err = await failure(client(hang, { timeoutMs: 20 }));
    expect(err.kind).toBe('timeout');
  });

  it('logs only the status by default: no body text, no key', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined);
    await failure(client(respond(400)));
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain('400');
    expect(logged).not.toContain(SECRET_BODY);
    expect(logged).not.toContain('Provider returned error');
    expect(logged).not.toContain('ProviderA');
    expect(logged).not.toContain(SECRET_KEY);
  });

  it('debug mode logs the upstream message and provider name, truncated to 300, never the prompt', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined);
    await failure(client(respond(400), { debugErrors: true }));
    const entry = warn.mock.calls[0]?.[0] as unknown as { upstreamMessage?: string; upstreamProvider?: string };
    expect(entry.upstreamProvider).toBe('ProviderA');
    expect(entry.upstreamMessage?.startsWith('Provider returned error')).toBe(true);
    expect(entry.upstreamMessage?.length).toBe(300);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain(SECRET_BODY);
    expect(logged).not.toContain(SECRET_KEY);
  });

  it('a 429 always logs the rate limit headers', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined);
    await failure(client(respond(429, { 'x-ratelimit-remaining': '0', 'retry-after': '30' })));
    expect(warn.mock.calls[0]?.[0]).toMatchObject({ status: 429, rateLimitRemaining: '0', retryAfter: '30' });
  });

  it('sends the key only in the Authorization header and returns the parsed completion', async () => {
    let seen: RequestInit | undefined;
    const ok = (async (_u: string, init?: RequestInit) => {
      seen = init;
      return new Response(JSON.stringify({ model: 'vendor/m', provider: 'P', choices: [], usage: null }), { status: 200 });
    }) as unknown as typeof fetch;
    const res = await client(ok).extract(req);
    expect((seen?.headers as Record<string, string>).Authorization).toBe(`Bearer ${SECRET_KEY}`);
    expect(String(seen?.body)).not.toContain(SECRET_KEY);
    expect(res.model).toBe('vendor/m');
    expect(res.provider).toBe('P');
  });
});
