import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sha256Hex } from '@/lib/audit/canonical';
import {
  dhashOfBytes,
  hamming64,
  loadRecordingRaw,
  readIndex,
  recordingDirName,
  resolveRecording,
  writeRecording,
  type RecordingIndex,
} from '@/lib/extraction/recordings';

const IMG = path.join(process.cwd(), 'fixtures', 'cmr-images');
const read = async (name: string) => new Uint8Array(await readFile(path.join(IMG, name)));

describe('recordingDirName', () => {
  it('replaces slash and colon with a double underscore', () => {
    expect(recordingDirName('google/gemma-4-31b-it:free')).toBe('google__gemma-4-31b-it__free');
    expect(recordingDirName('default')).toBe('default');
  });

  it.each(['', '.', '..', '../x', 'a/../b', '..\\x', 'a b', 'a\\b', '.hidden', 'x\u0000y', 'a..b'])(
    'rejects %j',
    (bad) => {
      expect(() => recordingDirName(bad)).toThrow();
    },
  );
});

describe('hamming64', () => {
  it('counts differing bits', () => {
    expect(hamming64('0000000000000000', '0000000000000000')).toBe(0);
    expect(hamming64('0000000000000000', 'ffffffffffffffff')).toBe(64);
    expect(hamming64('0000000000000001', '0000000000000003')).toBe(1);
  });
  it('rejects malformed hashes', () => {
    expect(() => hamming64('abc', '0000000000000000')).toThrow();
  });
});

describe('resolveRecording', () => {
  const entry = (sha: string, dhash: string | null) => ({
    file: 'x.json',
    sha256: sha.padEnd(64, '0'),
    dhash,
    latencyMs: 100,
    provider: 'p',
    usage: null,
  });
  const index: RecordingIndex = {
    model: 'm',
    toolChoice: 'auto',
    recordedAt: '2026-11-18T00:00:00.000Z',
    entries: {
      alpha: entry('aa', '0000000000000000'),
      beta: entry('bb', '00000000000000ff'),
      gamma: entry('cc', '0000000000000fff'),
    },
  };
  const miss = { sha256: '9'.repeat(64), dhash: null };

  it('scenario beats stem beats sha256 beats dHash', () => {
    const all = { scenario: 'alpha', stem: 'beta', sha256: 'cc'.padEnd(64, '0'), dhash: '0000000000000000' };
    expect(resolveRecording(index, all)).toBe('alpha');
    expect(resolveRecording(index, { ...all, scenario: undefined })).toBe('beta');
    expect(resolveRecording(index, { ...all, scenario: undefined, stem: undefined })).toBe('gamma');
    expect(resolveRecording(index, { ...all, scenario: undefined, stem: undefined, sha256: miss.sha256 })).toBe('alpha');
  });

  it('an unknown scenario or stem falls through to the next step', () => {
    expect(resolveRecording(index, { ...miss, scenario: 'nope', stem: 'beta' })).toBe('beta');
    expect(resolveRecording(index, { ...miss, scenario: 'nope', stem: 'nope' })).toBeNull();
  });

  it('matches the nearest dHash within distance 10 and the smaller distance wins', () => {
    expect(resolveRecording(index, { ...miss, dhash: '000000000000007f' })).toBe('beta'); // 1 from beta, 7 from alpha
    expect(resolveRecording(index, { ...miss, dhash: '0000000000000003' })).toBe('alpha'); // 2 from alpha, 6 from beta
  });

  it('does not match beyond distance 10 and never matches without a hash', () => {
    expect(resolveRecording(index, { ...miss, dhash: 'ffffffffffffffff' })).toBeNull();
    expect(resolveRecording(index, { ...miss, dhash: '00000000000007ff' })).toBe('gamma'); // 1 from gamma
    expect(resolveRecording(index, { ...miss, dhash: '0000000003ffffff' })).toBeNull(); // 14 or more bits from every entry
    expect(resolveRecording(index, miss)).toBeNull();
  });

  it('never resolves prototype or traversal keys', () => {
    for (const s of ['__proto__', 'constructor', 'toString', '../alpha', 'alpha/../beta']) {
      expect(resolveRecording(index, { ...miss, scenario: s, stem: s })).toBeNull();
    }
  });
});

describe('dhashOfBytes', () => {
  it('is stable under a quality-85 re-encode at 70 percent size', async () => {
    const original = await read('pod-clean-100002.jpg');
    const meta = await sharp(Buffer.from(original)).metadata();
    const copy = await sharp(Buffer.from(original))
      .resize(Math.round((meta.width ?? 1000) * 0.7))
      .jpeg({ quality: 85 })
      .toBuffer();
    const d = hamming64(await dhashOfBytes(original), await dhashOfBytes(new Uint8Array(copy)));
    expect(d).toBeLessThanOrEqual(10);
  });

  it('separates two different fixtures by more than 10 bits', async () => {
    const a = await dhashOfBytes(await read('pod-clean-100002.jpg'));
    const b = await dhashOfBytes(await read('not-a-cmr.jpg'));
    expect(hamming64(a, b)).toBeGreaterThan(10);
  });

  it('rejects bytes that are not an image', async () => {
    await expect(dhashOfBytes(new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]))).rejects.toThrow();
  });
});

describe('writeRecording, readIndex, loadRecordingRaw', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'cmr-rec-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('readIndex returns null for a missing set', async () => {
    expect(await readIndex('nothing-here', root)).toBeNull();
  });

  it('writes the raw body byte for byte and merges entries into a sorted LF index', async () => {
    const bytes = await read('pod-clean-100002.jpg');
    const rawText = '{"id":"gen-1",  "model":"vendor/m:free", "choices":[]}\r\n';
    const meta = {
      model: 'vendor/m:free',
      toolChoice: 'auto' as const,
      pageBytes: bytes,
      latencyMs: 4200,
      provider: 'prov',
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      recordedAt: '2026-11-18T10:00:00.000Z',
    };
    const entry = await writeRecording('vendor__m__free', 'pod-clean-100002', rawText, meta, root);
    await writeRecording('vendor__m__free', 'a-second', { hello: 'world' }, { ...meta, pageBytes: await read('not-a-cmr.jpg') }, root);

    expect(await readFile(path.join(root, 'vendor__m__free', 'pod-clean-100002.json'), 'utf8')).toBe(rawText);
    expect(entry.sha256).toBe(sha256Hex(bytes));
    expect(entry.dhash).toMatch(/^[0-9a-f]{16}$/);

    const indexText = await readFile(path.join(root, 'vendor__m__free', 'index.json'), 'utf8');
    expect(indexText).not.toContain('\r');
    expect(indexText.endsWith('}\n')).toBe(true);
    const index = await readIndex('vendor__m__free', root);
    expect(index?.model).toBe('vendor/m:free');
    expect(Object.keys(index?.entries ?? {})).toEqual(['a-second', 'pod-clean-100002']);
    expect(index?.entries['pod-clean-100002']).toMatchObject({ latencyMs: 4200, provider: 'prov' });

    const raw = await loadRecordingRaw('vendor__m__free', { file: 'a-second.json' }, root);
    expect(raw).toEqual({ hello: 'world' });
  });

  it('keeps the dhash null for bytes that are not an image', async () => {
    const e = await writeRecording(
      'set',
      'junk',
      '{}',
      { model: 'm', toolChoice: null, pageBytes: new Uint8Array([1, 2, 3]), latencyMs: 1, provider: null, usage: null },
      root,
    );
    expect(e.dhash).toBeNull();
  });

  it('refuses traversal in the directory, the stem and the entry file name', async () => {
    const meta = { model: 'm', toolChoice: null, pageBytes: new Uint8Array([1]), latencyMs: 1, provider: null, usage: null };
    await expect(writeRecording('../evil', 'x', '{}', meta, root)).rejects.toThrow();
    await expect(writeRecording('ok', '../x', '{}', meta, root)).rejects.toThrow();
    await expect(writeRecording('ok', 'index', '{}', meta, root)).rejects.toThrow();
    for (const file of ['../index.json', 'a/b.json', '..\\x.json', 'index.json', '.hidden.json']) {
      await expect(loadRecordingRaw('ok', { file }, root)).rejects.toThrow();
    }
    await expect(readIndex('../x', root)).rejects.toThrow();
  });
});
