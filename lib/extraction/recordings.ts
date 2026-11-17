import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import { sha256Hex } from '@/lib/audit/canonical';

// Recorded model answers (D-07, D-17). A recording set is a directory fixtures/recordings/<dir>/ with
// index.json plus one <stem>.json per image holding the chat-completion body exactly as received.
// Nothing here ever builds a path from request input: directory names are validated, stems only
// match keys that exist in the index, and an index entry can only point at a plain file name.

export const RECORDINGS_ROOT = path.join(process.cwd(), 'fixtures', 'recordings');

/** Hamming distance (of 64 bits) up to which a perceptual hash still counts as the same image. */
export const DHASH_MAX_DISTANCE = 10;

const SAFE_DIR_RE = /^[a-z0-9._-]+$/i;
const STEM_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const FILE_RE = /^[a-z0-9][a-z0-9_.-]*\.json$/;
const HEX64_RE = /^[0-9a-f]{16}$/;
const INDEX_FILE = 'index.json';

function assertSafeDir(name: string): string {
  if (!name || name.startsWith('.') || name.includes('..') || !SAFE_DIR_RE.test(name)) {
    throw new Error(`unsafe recording set name: ${JSON.stringify(name)}`);
  }
  return name;
}

/** 'google/gemma-4-31b-it:free' becomes 'google__gemma-4-31b-it__free'. Anything unsafe throws. */
export function recordingDirName(slug: string): string {
  return assertSafeDir(slug.replace(/[/:]/g, '__'));
}

const usageSchema = z
  .object({
    prompt_tokens: z.number().optional(),
    completion_tokens: z.number().optional(),
    total_tokens: z.number().optional(),
  })
  .nullable();

export const recordingEntrySchema = z.object({
  file: z.string().regex(FILE_RE).refine((f) => !f.includes('..') && f !== INDEX_FILE),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  dhash: z.string().regex(HEX64_RE).nullable(),
  latencyMs: z.number().nonnegative(),
  provider: z.string().nullable(),
  usage: usageSchema,
});
export type RecordingEntry = z.infer<typeof recordingEntrySchema>;

export const recordingIndexSchema = z.object({
  model: z.string(),
  toolChoice: z.enum(['forced', 'auto']).nullable(),
  recordedAt: z.string(),
  /** Free text, for example "unit-test fixture, not a model recording". */
  note: z.string().optional(),
  entries: z.record(z.string().regex(STEM_RE), recordingEntrySchema),
});
export type RecordingIndex = z.infer<typeof recordingIndexSchema>;

// ---------------------------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------------------------

/** Number of differing bits of two 16-hex-character hashes. */
export function hamming64(a: string, b: string): number {
  if (!HEX64_RE.test(a) || !HEX64_RE.test(b)) throw new Error('hamming64 needs two 16-character hex hashes');
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (x > 0n) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

/**
 * 64-bit difference hash: greyscale, 9x8, bit = pixel < right neighbour. It survives the client canvas
 * re-encode of a file (JPEG quality, small resize) and does NOT survive a photograph of a printed page.
 */
export async function dhashOfBytes(bytes: Uint8Array): Promise<string> {
  const { data, info } = await sharp(Buffer.from(bytes))
    .rotate()
    .flatten({ background: '#ffffff' })
    .greyscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const stride = info.channels;
  let hex = '';
  let nibble = 0;
  let bits = 0;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const left = data[(y * 9 + x) * stride] ?? 0;
      const right = data[(y * 9 + x + 1) * stride] ?? 0;
      nibble = (nibble << 1) | (left < right ? 1 : 0);
      bits += 1;
      if (bits === 4) {
        hex += nibble.toString(16);
        nibble = 0;
        bits = 0;
      }
    }
  }
  return hex;
}

export type ResolveQuery = {
  /** Explicit scenario, set by server-side seeding code only. */
  scenario?: string;
  /** Stem of the uploaded file name. */
  stem?: string;
  sha256: string;
  /** null when the page could not be decoded as an image. */
  dhash: string | null;
};

/**
 * Which recording answers this image: explicit scenario, file-name stem, exact sha256 of page 1, then the
 * nearest perceptual hash within DHASH_MAX_DISTANCE. Returns the index key or null. A scenario or stem only
 * hits when it is a key of the index, so no path is ever derived from it.
 */
export function resolveRecording(index: RecordingIndex, query: ResolveQuery): string | null {
  const has = (key: string | undefined): key is string => key !== undefined && Object.hasOwn(index.entries, key);
  const scenario = query.scenario?.toLowerCase();
  if (has(scenario)) return scenario;
  const stem = query.stem?.toLowerCase();
  if (has(stem)) return stem;

  const entries = Object.entries(index.entries);
  const exact = entries.find(([, e]) => e.sha256 === query.sha256);
  if (exact) return exact[0];

  if (query.dhash && HEX64_RE.test(query.dhash)) {
    let best: { key: string; distance: number } | null = null;
    for (const [key, e] of entries) {
      if (!e.dhash) continue;
      const distance = hamming64(query.dhash, e.dhash);
      if (distance <= DHASH_MAX_DISTANCE && (best === null || distance < best.distance)) best = { key, distance };
    }
    if (best) return best.key;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// File system (the root is a parameter so tests use a temp directory)
// ---------------------------------------------------------------------------------------------

/** Reads and validates `<root>/<dir>/index.json`. Returns null when the set does not exist. */
export async function readIndex(dir: string, root: string = RECORDINGS_ROOT): Promise<RecordingIndex | null> {
  const file = path.join(root, assertSafeDir(dir), INDEX_FILE);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  return recordingIndexSchema.parse(JSON.parse(text));
}

/** The recorded chat-completion body of one entry. The entry file name is checked again here (T-03-27). */
export async function loadRecordingRaw(
  dir: string,
  entry: Pick<RecordingEntry, 'file'>,
  root: string = RECORDINGS_ROOT,
): Promise<unknown> {
  if (!FILE_RE.test(entry.file) || entry.file.includes('..') || entry.file === INDEX_FILE) {
    throw new Error(`unsafe recording file name: ${JSON.stringify(entry.file)}`);
  }
  return JSON.parse(await readFile(path.join(root, assertSafeDir(dir), entry.file), 'utf8')) as unknown;
}

export type RecordingMeta = {
  model: string;
  toolChoice: 'forced' | 'auto' | null;
  /** The exact bytes of page 1 that were sent to the model. */
  pageBytes: Uint8Array;
  latencyMs: number;
  provider: string | null;
  usage: RecordingEntry['usage'];
  recordedAt?: string;
  note?: string;
};

/**
 * Stores one recording. `raw` is the response text exactly as received (written byte for byte); an object is
 * serialised with two-space indentation. The index entry is merged into index.json (LF, trailing newline).
 */
export async function writeRecording(
  dir: string,
  stem: string,
  raw: string | object,
  meta: RecordingMeta,
  root: string = RECORDINGS_ROOT,
): Promise<RecordingEntry> {
  const safeDir = assertSafeDir(dir);
  if (!STEM_RE.test(stem) || stem === 'index') throw new Error(`unsafe recording stem: ${JSON.stringify(stem)}`);
  const dirPath = path.join(root, safeDir);
  await mkdir(dirPath, { recursive: true });

  const file = `${stem}.json`;
  await writeFile(path.join(dirPath, file), typeof raw === 'string' ? raw : `${JSON.stringify(raw, null, 2)}\n`);

  const entry: RecordingEntry = {
    file,
    sha256: sha256Hex(meta.pageBytes),
    dhash: await dhashOfBytes(meta.pageBytes).catch(() => null),
    latencyMs: meta.latencyMs,
    provider: meta.provider,
    usage: meta.usage,
  };
  const existing = await readIndex(safeDir, root);
  const index: RecordingIndex = existing ?? {
    model: meta.model,
    toolChoice: meta.toolChoice,
    recordedAt: meta.recordedAt ?? new Date().toISOString(),
    ...(meta.note ? { note: meta.note } : {}),
    entries: {},
  };
  index.entries = Object.fromEntries(
    Object.entries({ ...index.entries, [stem]: entry }).sort(([a], [b]) => a.localeCompare(b)),
  );
  await writeFile(path.join(dirPath, INDEX_FILE), `${JSON.stringify(index, null, 2)}\n`);
  return entry;
}
