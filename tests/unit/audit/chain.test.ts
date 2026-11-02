import { describe, expect, it } from 'vitest';
import { canonicalJson, dataHash, sha256Hex } from '@/lib/audit/canonical';
import { verifyChain } from '@/lib/audit/chain';
import { GENESIS, hashEvent } from '@/lib/audit/hash';
import type { JsonValue, StoredEvent, StoredFile, StoredVersion } from '@/lib/audit/types';

const CMR = 'cmr_chain';

function buildEvents(): StoredEvent[] {
  const specs: Array<{ type: string; payload: JsonValue; at: string }> = [
    { type: 'received', payload: { pages: 2 }, at: '2026-11-02T10:00:00.001Z' },
    { type: 'extracted', payload: { model: 'mock', score: 0.85 }, at: '2026-11-02T10:00:05.002Z' },
    { type: 'approved', payload: { by: 'system' }, at: '2026-11-02T10:00:06.003Z' },
  ];
  const out: StoredEvent[] = [];
  let prevHash = GENESIS;
  specs.forEach((s, i) => {
    const input = {
      v: 1 as const,
      cmrId: CMR,
      seq: i + 1,
      type: s.type,
      actor: { ref: 'actor_1', kind: 'system' as const },
      payload: s.payload,
      at: s.at,
      prevHash,
    };
    const { canonical, hash } = hashEvent(input);
    out.push({ ...input, hash, canonical });
    prevHash = hash;
  });
  return out;
}

function buildVersions(): StoredVersion[] {
  return [{ id: 1 }, { id: 2, extra: 'Łódź' }].map((data, i) => ({
    versionNo: i + 1,
    data: data as JsonValue,
    canonical: canonicalJson(data),
    dataHash: dataHash(data),
  }));
}

function buildFiles(): StoredFile[] {
  return [new Uint8Array([1, 2, 3]), new Uint8Array([9, 8, 7, 6])].map((bytes, i) => ({
    id: `file_${i + 1}`,
    page: i + 1,
    sha256: sha256Hex(bytes),
    bytes,
  }));
}

function at<T>(arr: T[], i: number): T {
  const v = arr[i];
  if (v === undefined) throw new Error('test fixture index out of range');
  return v;
}

type Data = { events: StoredEvent[]; versions: StoredVersion[]; files: StoredFile[] };

function run(mutate?: (d: Data) => void) {
  const d: Data = { events: buildEvents(), versions: buildVersions(), files: buildFiles() };
  mutate?.(d);
  return verifyChain({ cmrId: CMR, ...d });
}

describe('verifyChain (FR-T-03)', () => {
  it('accepts a valid chain with versions and files', () => {
    const events = buildEvents();
    const v = verifyChain({ cmrId: CMR, events, versions: buildVersions(), files: buildFiles() });
    expect(v).toMatchObject({
      valid: true,
      brokenAtSeq: null,
      versionsValid: true,
      filesValid: true,
      entries: 3,
      headHash: at(events, 2).hash,
    });
    expect(v.problems).toEqual([]);
  });

  it('accepts events handed over in any order', () => {
    expect(run((d) => d.events.reverse()).valid).toBe(true);
  });

  it('accepts an empty chain', () => {
    const v = verifyChain({ cmrId: CMR, events: [], versions: [], files: [] });
    expect(v).toMatchObject({ valid: true, entries: 0, headHash: null });
  });

  it('detects a tampered payload at seq 2', () => {
    const v = run((d) => {
      d.events[1] = { ...at(d.events, 1), payload: { model: 'mock', score: 0.99 } };
    });
    expect(v.valid).toBe(false);
    expect(v.brokenAtSeq).toBe(2);
  });

  it('detects an altered prevHash', () => {
    const v = run((d) => {
      d.events[2] = { ...at(d.events, 2), prevHash: 'f'.repeat(64) };
    });
    expect(v.valid).toBe(false);
    expect(v.brokenAtSeq).toBe(3);
  });

  it('detects a first prevHash that is not GENESIS', () => {
    const v = run((d) => {
      d.events[0] = { ...at(d.events, 0), prevHash: 'f'.repeat(64) };
    });
    expect(v.brokenAtSeq).toBe(1);
  });

  it('detects a seq gap (1, 3)', () => {
    const v = run((d) => d.events.splice(1, 1));
    expect(v.valid).toBe(false);
    expect(v.brokenAtSeq).toBe(3);
  });

  it('detects an edited stored canonical string when the hash is untouched', () => {
    const v = run((d) => {
      d.events[1] = { ...at(d.events, 1), canonical: at(d.events, 1).canonical.replace('mock', 'real') };
    });
    expect(v.valid).toBe(false);
    expect(v.brokenAtSeq).toBe(2);
  });

  it('detects a jsonb payload that differs from the canonical string', () => {
    const v = run((d) => {
      d.events[0] = { ...at(d.events, 0), payload: { pages: 3 } };
    });
    expect(v.valid).toBe(false);
    expect(v.brokenAtSeq).toBe(1);
  });

  it('detects a hash replaced without recomputation', () => {
    const v = run((d) => {
      d.events[0] = { ...at(d.events, 0), hash: '0'.repeat(64) };
    });
    expect(v.brokenAtSeq).toBe(1);
  });

  it('reports versionsValid false when version data changed', () => {
    const v = run((d) => {
      d.versions[1] = { ...at(d.versions, 1), data: { id: 2, extra: 'changed' } };
    });
    expect(v.versionsValid).toBe(false);
    expect(v.valid).toBe(false);
    expect(v.brokenAtSeq).toBeNull();
  });

  it('reports versionsValid false when dataHash does not match canonical', () => {
    const v = run((d) => {
      d.versions[0] = { ...at(d.versions, 0), dataHash: 'a'.repeat(64) };
    });
    expect(v.versionsValid).toBe(false);
  });

  it('reports filesValid false when file bytes changed', () => {
    const v = run((d) => {
      d.files[0] = { ...at(d.files, 0), bytes: new Uint8Array([1, 2, 4]) };
    });
    expect(v.filesValid).toBe(false);
    expect(v.valid).toBe(false);
    expect(v.problems.join(' ')).toContain('file_1');
  });
});
