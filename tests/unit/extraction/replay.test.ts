import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { ExtractionTransportError } from '@/lib/extraction/client';
import { parseCompletion } from '@/lib/extraction/parse';
import { ReplayExtractionClient } from '@/lib/extraction/replay';

const ROOT = path.join(process.cwd(), 'tests', 'fixtures', 'recordings');
const IMG = path.join(process.cwd(), 'fixtures', 'cmr-images');
const now = new Date('2026-11-18T10:00:00.000Z');
const bytesOf = async (name: string) => new Uint8Array(await readFile(path.join(IMG, name)));
const client = (extra: ConstructorParameters<typeof ReplayExtractionClient>[0] = {}) =>
  new ReplayExtractionClient({ root: ROOT, set: 'test-set', latencyMs: 0, ...extra });

async function expectMiss(promise: Promise<unknown>, text: RegExp) {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ExtractionTransportError);
  expect((err as ExtractionTransportError).message).toMatch(text);
  expect((err as ExtractionTransportError).kind).toBe('bad_request');
}

describe('ReplayExtractionClient', () => {
  it('has mode replay', () => {
    expect(client().mode).toBe('replay');
  });

  it('replays the recorded body unchanged and marks it as replay', async () => {
    const recorded = JSON.parse(await readFile(path.join(ROOT, 'test-set', 'pod-clean-100002.json'), 'utf8')) as unknown;
    const res = await client({ forcedScenario: 'pod-clean-100002' }).extract({
      cmrId: 'c1',
      pages: [{ bytes: new Uint8Array([1, 2, 3]), mime: 'image/jpeg' }],
      now,
    });
    expect(res.raw).toEqual(recorded);
    expect(res.replay).toBe(true);
    expect(res.provider).toBe('replay:test-provider');
    expect(res.model).toBe('test-vendor/test-model:free');
    expect(res.usage).toEqual({ prompt_tokens: 5200, completion_tokens: 900, total_tokens: 6100 });
    expect(parseCompletion(res.raw).status).toBe('ok');
  });

  it('resolves by file name stem, by exact bytes and by perceptual hash of a re-encode', async () => {
    const original = await bytesOf('pod-clean-100002.jpg');
    const byStem = await client().extract({
      cmrId: 'c',
      pages: [{ bytes: new Uint8Array([9, 9, 9]), mime: 'image/jpeg', fileName: 'POD-Clean-100002.JPG' }],
      now,
    });
    expect(byStem.replay).toBe(true);

    const bySha = await client().extract({ cmrId: 'c', pages: [{ bytes: original, mime: 'image/jpeg', fileName: 'IMG_0001.jpg' }], now });
    expect(bySha.replay).toBe(true);

    const meta = await sharp(Buffer.from(original)).metadata();
    const copy = await sharp(Buffer.from(original))
      .resize(Math.round((meta.width ?? 1000) * 0.7))
      .jpeg({ quality: 85 })
      .toBuffer();
    const byHash = await client().extract({
      cmrId: 'c',
      pages: [{ bytes: new Uint8Array(copy), mime: 'image/jpeg', fileName: 'IMG_0002.jpg' }],
      now,
    });
    expect(byHash.replay).toBe(true);
  });

  it('throws a visible miss for an unknown image and never invents data', async () => {
    await expectMiss(
      client().extract({ cmrId: 'c', pages: [{ bytes: await bytesOf('not-a-cmr.jpg'), mime: 'image/jpeg', fileName: 'x.jpg' }], now }),
      /no recording for this image/,
    );
  });

  it('a miss also covers undecodable bytes, a missing set and a request without pages', async () => {
    await expectMiss(
      client().extract({ cmrId: 'c', pages: [{ bytes: new Uint8Array([1, 2, 3]), mime: 'image/jpeg' }], now }),
      /no recording/,
    );
    await expectMiss(
      client({ set: 'no-such-set' }).extract({ cmrId: 'c', pages: [{ bytes: new Uint8Array([1]), mime: 'image/jpeg' }], now }),
      /no recording set/,
    );
    await expectMiss(client().extract({ cmrId: 'c', pages: [], now }), /no page/);
  });

  it('a traversal set name or file name never reads outside the set', async () => {
    await expectMiss(
      client({ set: '../test-set' }).extract({ cmrId: 'c', pages: [{ bytes: new Uint8Array([1]), mime: 'image/jpeg' }], now }),
      /not readable/,
    );
    await expectMiss(
      client({ forcedScenario: '../../index' }).extract({ cmrId: 'c', pages: [{ bytes: new Uint8Array([1]), mime: 'image/jpeg', fileName: '../../x.jpg' }], now }),
      /no recording for this image/,
    );
  });

  it('the simulated latency is the smaller of the recorded and the configured value, and abortable', async () => {
    const page = { bytes: new Uint8Array([1]), mime: 'image/jpeg', fileName: 'pod-clean-100002.jpg' };
    expect((await client({ latencyMs: 0 }).extract({ cmrId: 'c', pages: [page], now })).latencyMs).toBe(0);
    expect((await client({ latencyMs: 20 }).extract({ cmrId: 'c', pages: [page], now })).latencyMs).toBe(20);
    const controller = new AbortController();
    controller.abort(new Error('stop'));
    await expect(client({ latencyMs: 1000 }).extract({ cmrId: 'c', pages: [page], now, signal: controller.signal })).rejects.toThrow('stop');
  });
});
