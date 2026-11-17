import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ExtractionTransportError } from '@/lib/extraction/client';
import { OpenRouterClient, type RequestConfig } from '@/lib/extraction/openrouter';
import { FallbackExtractionClient, ReplayExtractionClient } from '@/lib/extraction/replay';

const ROOT = path.join(process.cwd(), 'tests', 'fixtures', 'recordings');
const now = new Date('2026-11-18T10:00:00.000Z');
const config: RequestConfig = {
  model: 'vendor/vision:free',
  toolChoice: 'auto',
  dataCollection: 'allow',
  orderRefPattern: 'DSV-RD-\d{4}-\d{6}',
};
const known = { cmrId: 'c', now, pages: [{ bytes: new Uint8Array([1]), mime: 'image/jpeg', fileName: 'pod-clean-100002.jpg' }] };
const unknown = { cmrId: 'c', now, pages: [{ bytes: new Uint8Array([1]), mime: 'image/jpeg', fileName: 'holiday.jpg' }] };

const replay = () => new ReplayExtractionClient({ root: ROOT, set: 'test-set', latencyMs: 0 });
const live = (fetchFn: typeof fetch) => new OpenRouterClient({ fetchFn, apiKey: 'test-key', config, timeoutMs: 5000, debugErrors: false });
const status = (code: number) => vi.fn(async () => new Response('{}', { status: code })) as unknown as typeof fetch;

describe('EXTRACTION_FALLBACK=none (the live client alone)', () => {
  it('propagates a transport error unchanged', async () => {
    await expect(live(status(503)).extract(known)).rejects.toMatchObject({ name: 'ExtractionTransportError', kind: 'server', status: 503 });
  });
});

describe('FallbackExtractionClient (EXTRACTION_FALLBACK=replay)', () => {
  it.each([
    ['rate_limit', 429],
    ['bad_request', 400],
    ['server', 503],
  ])('a %s error falls back to the recording for a known image', async (_kind, code) => {
    const fetchFn = status(code);
    const client = new FallbackExtractionClient(live(fetchFn), replay());
    const res = await client.extract(known);
    expect(client.mode).toBe('live');
    expect(res.replay).toBe(true);
    expect(res.provider).toBe('replay:test-provider');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('a network error and a timeout also fall back', async () => {
    const boom = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect((await new FallbackExtractionClient(live(boom), replay()).extract(known)).replay).toBe(true);
  });

  it('a miss rethrows the ORIGINAL transport error, not the replay miss', async () => {
    const client = new FallbackExtractionClient(live(status(429)), replay());
    const err = await client.extract(unknown).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ExtractionTransportError);
    expect((err as ExtractionTransportError).kind).toBe('rate_limit');
    expect((err as ExtractionTransportError).message).toContain('HTTP 429');
    expect((err as ExtractionTransportError).message).not.toContain('replay');
  });

  it('a missing recording set also rethrows the original error', async () => {
    const client = new FallbackExtractionClient(live(status(503)), new ReplayExtractionClient({ root: ROOT, set: 'absent', latencyMs: 0 }));
    await expect(client.extract(known)).rejects.toMatchObject({ kind: 'server', status: 503 });
  });

  it('does not trigger on a successful HTTP answer, even with unusable content', async () => {
    const body = { id: 'x', model: 'vendor/vision:free', provider: 'p', choices: [{ finish_reason: 'stop', message: { content: 'sorry, no' } }] };
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
    const res = await new FallbackExtractionClient(live(fetchFn), replay()).extract(known);
    expect(res.replay).toBeUndefined();
    expect(res.raw).toEqual(body);
    expect(res.provider).toBe('p');
  });

  it('does not swallow errors that are not transport errors', async () => {
    const broken = { mode: 'live' as const, extract: vi.fn(async () => { throw new Error('bug'); }) };
    await expect(new FallbackExtractionClient(broken, replay()).extract(known)).rejects.toThrow('bug');
  });
});
