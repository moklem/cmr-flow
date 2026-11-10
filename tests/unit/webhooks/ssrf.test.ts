import type dns from 'node:dns';
import { describe, expect, it } from 'vitest';
import { checkWebhookUrl, isBlockedIp, makeSafeLookup } from '@/lib/webhooks/ssrf';

describe('isBlockedIp (T-02-27)', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '::1',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
    'not-an-ip',
    '',
  ])('blocks %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8'])('allows %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(false);
  });
});

describe('checkWebhookUrl (D-12)', () => {
  const prod = { allowLocal: false };
  const dev = { allowLocal: true };

  it('accepts a public https URL', () => {
    const r = checkWebhookUrl('https://hooks.example.com/x', prod);
    expect(r.ok).toBe(true);
  });

  it.each([
    ['plain http', 'http://example.com'],
    ['credentials', 'https://user:pw@hooks.example.com/x'],
    ['ipv4 loopback literal', 'https://127.0.0.1'],
    ['ipv6 loopback literal', 'https://[::1]'],
    ['ipv4-mapped ipv6 literal', 'https://[::ffff:7f00:1]'],
    ['metadata address', 'https://169.254.169.254'],
    ['decimal ip', 'https://2130706433'],
    ['hex ip', 'https://0x7f.1'],
    ['trailing dot localhost', 'https://localhost.'],
    ['localhost in production', 'https://localhost'],
    ['http localhost in production', 'http://localhost:4000'],
    ['ftp scheme', 'ftp://example.com'],
    ['garbage', 'not a url'],
  ])('rejects %s in production mode', (_n, url) => {
    expect(checkWebhookUrl(url, prod).ok).toBe(false);
  });

  it('with allowLocal accepts the three loopback names over http', () => {
    expect(checkWebhookUrl('http://localhost:4000', dev).ok).toBe(true);
    expect(checkWebhookUrl('http://127.0.0.1:4000', dev).ok).toBe(true);
    expect(checkWebhookUrl('http://[::1]:4000', dev).ok).toBe(true);
  });

  it('with allowLocal still rejects other private hosts and plain http to public hosts', () => {
    expect(checkWebhookUrl('http://10.0.0.5', dev).ok).toBe(false);
    expect(checkWebhookUrl('https://10.0.0.5', dev).ok).toBe(false);
    expect(checkWebhookUrl('https://169.254.169.254/', dev).ok).toBe(false);
    expect(checkWebhookUrl('http://example.com', dev).ok).toBe(false);
  });
});

type Answer = { address: string; family: number }[];
function fakeLookup(answer: Answer | Error): typeof dns.lookup {
  return ((_h: string, _o: unknown, cb: (e: Error | null, a?: Answer) => void) => {
    if (answer instanceof Error) cb(answer);
    else cb(null, answer);
  }) as unknown as typeof dns.lookup;
}

function run(lookup: ReturnType<typeof makeSafeLookup>, host: string, all: boolean) {
  return new Promise<{ err: (Error & { code?: string }) | null; address?: unknown; family?: number }>((resolve) => {
    lookup(host, { all }, (err, address, family) => resolve({ err, address, family }));
  });
}

describe('makeSafeLookup', () => {
  it('rejects a name that resolves to a private address with SSRF_BLOCKED', async () => {
    const l = makeSafeLookup({ allowLocal: false, lookup: fakeLookup([{ address: '10.0.0.5', family: 4 }]) });
    const r = await run(l, 'evil.example.com', true);
    expect(r.err?.code).toBe('SSRF_BLOCKED');
  });

  it('rejects when any one of several answers is blocked', async () => {
    const l = makeSafeLookup({
      allowLocal: false,
      lookup: fakeLookup([
        { address: '8.8.8.8', family: 4 },
        { address: '169.254.169.254', family: 4 },
      ]),
    });
    expect((await run(l, 'mixed.example.com', true)).err?.code).toBe('SSRF_BLOCKED');
    expect((await run(l, 'mixed.example.com', false)).err?.code).toBe('SSRF_BLOCKED');
  });

  it('rejects an empty answer', async () => {
    const l = makeSafeLookup({ allowLocal: false, lookup: fakeLookup([]) });
    expect((await run(l, 'empty.example.com', true)).err?.code).toBe('SSRF_BLOCKED');
  });

  it('passes a public answer through in both call styles', async () => {
    const l = makeSafeLookup({ allowLocal: false, lookup: fakeLookup([{ address: '8.8.8.8', family: 4 }]) });
    const all = await run(l, 'ok.example.com', true);
    expect(all.err).toBeNull();
    expect(all.address).toEqual([{ address: '8.8.8.8', family: 4 }]);
    const single = await run(l, 'ok.example.com', false);
    expect(single.err).toBeNull();
    expect(single.address).toBe('8.8.8.8');
    expect(single.family).toBe(4);
  });

  it('forwards resolver errors', async () => {
    const l = makeSafeLookup({ allowLocal: false, lookup: fakeLookup(new Error('ENOTFOUND')) });
    expect((await run(l, 'nx.example.com', true)).err?.message).toBe('ENOTFOUND');
  });

  it('lets the localhost name through only with allowLocal', async () => {
    const lo = fakeLookup([{ address: '127.0.0.1', family: 4 }]);
    expect((await run(makeSafeLookup({ allowLocal: true, lookup: lo }), 'localhost', true)).err).toBeNull();
    expect((await run(makeSafeLookup({ allowLocal: false, lookup: lo }), 'localhost', true)).err?.code).toBe('SSRF_BLOCKED');
    expect((await run(makeSafeLookup({ allowLocal: true, lookup: lo }), 'internal.example.com', true)).err?.code).toBe('SSRF_BLOCKED');
  });
});
