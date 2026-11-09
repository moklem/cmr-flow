import { describe, expect, it } from 'vitest';
import { canonicalJson, dataHash, sha256Hex } from '@/lib/audit/canonical';
import { verifyChain } from '@/lib/audit/chain';
import { GENESIS, hashEvent } from '@/lib/audit/hash';
import type { ChainHead, JsonValue, StoredEvent, StoredFile, StoredVersion } from '@/lib/audit/types';

const CMR = 'cmr_chain';

const VERSION_DATA = [{ id: 1 }, { id: 2, extra: 'Łódź' }];
const FILE_BYTES = [new Uint8Array([1, 2, 3]), new Uint8Array([9, 8, 7, 6])];

function chainOf(specs: Array<{ type: string; payload: JsonValue; at: string }>): StoredEvent[] {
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

function buildEvents(): StoredEvent[] {
  return chainOf([
    {
      type: 'captured',
      payload: {
        moment: 'DELIVERY_POD',
        pages: FILE_BYTES.map((b, i) => ({ page: i + 1, sha256: sha256Hex(b), bytes: b.length, mime: 'image/jpeg' })),
      },
      at: '2026-11-02T10:00:00.001Z',
    },
    {
      type: 'extracted',
      payload: { model: 'mock', score: 0.85, version: { versionNo: 1, dataHash: dataHash(VERSION_DATA[0]) } },
      at: '2026-11-02T10:00:05.002Z',
    },
    {
      type: 'office_edit',
      payload: { by: 'clerk', version: { versionNo: 2, dataHash: dataHash(VERSION_DATA[1]) } },
      at: '2026-11-02T10:00:06.003Z',
    },
  ]);
}

function buildVersions(): StoredVersion[] {
  return VERSION_DATA.map((data, i) => ({
    versionNo: i + 1,
    data: data as JsonValue,
    canonical: canonicalJson(data),
    dataHash: dataHash(data),
  }));
}

function buildFiles(): StoredFile[] {
  return FILE_BYTES.map((bytes, i) => ({
    id: `file_${i + 1}`,
    kind: 'ORIGINAL_PAGE',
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

type Data = { events: StoredEvent[]; versions: StoredVersion[]; files: StoredFile[]; head: ChainHead | null };

function headOf(events: StoredEvent[]): ChainHead {
  const last = at(events, events.length - 1);
  return { seq: last.seq, hash: last.hash };
}

function run(mutate?: (d: Data) => void) {
  const events = buildEvents();
  const d: Data = { events, versions: buildVersions(), files: buildFiles(), head: headOf(events) };
  mutate?.(d);
  return verifyChain({ cmrId: CMR, ...d });
}

/** Re-chain a changed event list so only the anchor checks (not the hash links) can notice. */
function rechain(events: StoredEvent[], edit: (specs: Array<{ type: string; payload: JsonValue; at: string }>) => void) {
  const specs = events.map((e) => ({ type: e.type, payload: e.payload, at: e.at }));
  edit(specs);
  return chainOf(specs);
}

describe('verifyChain (FR-T-03)', () => {
  it('accepts a valid chain with versions and files', () => {
    const events = buildEvents();
    const v = verifyChain({
      cmrId: CMR,
      events,
      versions: buildVersions(),
      files: buildFiles(),
      head: headOf(events),
    });
    expect(v).toMatchObject({
      valid: true,
      brokenAtSeq: null,
      versionsValid: true,
      filesValid: true,
      headValid: true,
      anchorsValid: true,
      failures: [],
      entries: 3,
      headHash: at(events, 2).hash,
    });
    expect(v.problems).toEqual([]);
  });

  it('accepts events handed over in any order', () => {
    expect(run((d) => d.events.reverse()).valid).toBe(true);
  });

  it('accepts an empty chain', () => {
    const v = verifyChain({ cmrId: CMR, events: [], versions: [], files: [], head: { seq: 0, hash: GENESIS } });
    expect(v).toMatchObject({ valid: true, entries: 0, headHash: null, failures: [] });
  });

  it('detects a tampered payload at seq 2', () => {
    const v = run((d) => {
      d.events[1] = { ...at(d.events, 1), payload: { model: 'mock', score: 0.99 } };
    });
    expect(v.valid).toBe(false);
    expect(v.brokenAtSeq).toBe(2);
    expect(v.failures).toContain('chain');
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
    expect(v.failures).toEqual(['versions']);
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
    expect(v.failures).toContain('files');
  });
});

describe('verifyChain: chain head against the record (CR-01)', () => {
  it('fails when the last event was deleted', () => {
    const v = run((d) => d.events.pop());
    expect(v.valid).toBe(false);
    expect(v.headValid).toBe(false);
    expect(v.brokenAtSeq).toBeNull();
    expect(v.entries).toBe(2);
    expect(v.failures).toContain('head');
    expect(v.problems.join(' ')).toContain('chain head');
  });

  it('fails when the last two events were deleted', () => {
    const v = run((d) => d.events.splice(1));
    expect(v.headValid).toBe(false);
    expect(v.valid).toBe(false);
  });

  it('fails when all events were deleted', () => {
    const v = run((d) => {
      d.events.length = 0;
    });
    expect(v.valid).toBe(false);
    expect(v.headValid).toBe(false);
    expect(v.headHash).toBeNull();
    expect(v.failures).toContain('head');
  });

  it('fails when a well-formed event was appended that the record does not know', () => {
    const v = run((d) => {
      d.events = rechain(d.events, (specs) =>
        specs.push({ type: 'approved', payload: { by: 'attacker' }, at: '2026-11-02T11:00:00.000Z' }),
      );
    });
    expect(v.brokenAtSeq).toBeNull();
    expect(v.headValid).toBe(false);
    expect(v.valid).toBe(false);
  });

  it('fails when the record head hash differs', () => {
    const v = run((d) => {
      d.head = { seq: 3, hash: '0'.repeat(64) };
    });
    expect(v.headValid).toBe(false);
  });

  it('fails when the record head seq is ahead of the events', () => {
    const v = run((d) => {
      d.head = { seq: 4, hash: at(d.events, 2).hash };
    });
    expect(v.headValid).toBe(false);
  });

  it('skips the head check when the caller supplies no head (older callers)', () => {
    const v = run((d) => {
      d.head = null;
      d.events.pop();
      d.versions.pop();
    });
    expect(v.headValid).toBe(true);
    expect(v.valid).toBe(true);
  });
});

describe('verifyChain: versions against the event fingerprints (CR-01)', () => {
  it('fails when a version row was deleted', () => {
    const v = run((d) => d.versions.pop());
    expect(v.valid).toBe(false);
    expect(v.versionsValid).toBe(false);
    expect(v.anchorsValid).toBe(false);
    expect(v.failures).toEqual(['versionAnchors']);
    expect(v.problems.join(' ')).toContain('that version is missing');
  });

  it('fails when the first version row was deleted (gap and missing anchor)', () => {
    const v = run((d) => d.versions.shift());
    expect(v.valid).toBe(false);
    expect(v.failures).toEqual(['versions', 'versionAnchors']);
  });

  it('fails when data, canonical and dataHash of a version were rewritten together', () => {
    const forged = { id: 2, extra: 'forged' };
    const v = run((d) => {
      d.versions[1] = { versionNo: 2, data: forged, canonical: canonicalJson(forged), dataHash: dataHash(forged) };
    });
    expect(v.versionsValid).toBe(false);
    expect(v.valid).toBe(false);
    expect(v.failures).toEqual(['versionAnchors']);
    expect(v.problems.join(' ')).toContain('fingerprint in event seq 3');
  });

  it('fails when an extra version row was inserted that no event references', () => {
    const extra = { id: 3 };
    const v = run((d) => {
      d.versions.push({ versionNo: 3, data: extra, canonical: canonicalJson(extra), dataHash: dataHash(extra) });
    });
    expect(v.valid).toBe(false);
    expect(v.problems.join(' ')).toContain('version 3 is not referenced');
  });

  it('fails when version numbers have a gap', () => {
    const v = run((d) => {
      d.versions[1] = { ...at(d.versions, 1), versionNo: 3 };
    });
    expect(v.valid).toBe(false);
    expect(v.failures).toContain('versions');
  });

  it('fails when two events reference the same version', () => {
    const events = rechain(buildEvents(), (specs) =>
      specs.push({
        type: 'office_edit',
        payload: { version: { versionNo: 2, dataHash: dataHash(VERSION_DATA[1]) } },
        at: '2026-11-02T10:00:07.000Z',
      }),
    );
    const v = verifyChain({ cmrId: CMR, events, versions: buildVersions(), files: buildFiles(), head: headOf(events) });
    expect(v.valid).toBe(false);
    expect(v.problems.join(' ')).toContain('referenced by 2 events');
  });

  it('accepts a record with no versions yet (young record, only a captured event)', () => {
    const events = rechain(buildEvents(), (specs) => specs.splice(1));
    const v = verifyChain({ cmrId: CMR, events, versions: [], files: buildFiles(), head: headOf(events) });
    expect(v.valid).toBe(true);
    expect(v.failures).toEqual([]);
  });

  it('accepts a first event whose payload is not an object (wrapped by the kernel)', () => {
    const events = chainOf([
      { type: 'captured', payload: { pages: [] }, at: '2026-11-02T10:00:00.001Z' },
      {
        type: 'note',
        payload: { value: 'text', version: { versionNo: 1, dataHash: dataHash(VERSION_DATA[0]) } },
        at: '2026-11-02T10:00:01.001Z',
      },
    ]);
    const v = verifyChain({
      cmrId: CMR,
      events,
      versions: buildVersions().slice(0, 1),
      files: [],
      head: headOf(events),
    });
    expect(v.valid).toBe(true);
  });

  it('ignores a version key that is not a fingerprint', () => {
    const events = chainOf([
      { type: 'captured', payload: { pages: [] }, at: '2026-11-02T10:00:00.001Z' },
      { type: 'note', payload: { version: 'v2' }, at: '2026-11-02T10:00:01.001Z' },
    ]);
    const v = verifyChain({ cmrId: CMR, events, versions: [], files: [], head: headOf(events) });
    expect(v.valid).toBe(true);
  });
});

describe('verifyChain: stored files against the captured event (CR-01)', () => {
  it('fails when the file sha256 and bytes were rewritten together', () => {
    const forged = new Uint8Array([6, 6, 6]);
    const v = run((d) => {
      d.files[0] = { ...at(d.files, 0), bytes: forged, sha256: sha256Hex(forged) };
    });
    expect(v.filesValid).toBe(false);
    expect(v.valid).toBe(false);
    expect(v.failures).toEqual(['fileAnchors']);
    expect(v.problems.join(' ')).toContain('page 1');
  });

  it('fails when only the stored sha256 was rewritten', () => {
    const v = run((d) => {
      d.files[1] = { ...at(d.files, 1), sha256: 'b'.repeat(64) };
    });
    expect(v.valid).toBe(false);
    expect(v.failures).toEqual(expect.arrayContaining(['files', 'fileAnchors']));
  });

  it('fails when a FileRef row was deleted', () => {
    const v = run((d) => d.files.pop());
    expect(v.valid).toBe(false);
    expect(v.failures).toEqual(['fileAnchors']);
    expect(v.problems.join(' ')).toContain('page 2 recorded in event seq 1 has no stored file');
  });

  it('fails when all FileRef rows were deleted', () => {
    const v = run((d) => {
      d.files.length = 0;
    });
    expect(v.valid).toBe(false);
    expect(v.filesValid).toBe(false);
  });

  it('fails when an original page was added that the captured event does not list', () => {
    const extra = new Uint8Array([5, 5]);
    const v = run((d) => {
      d.files.push({ id: 'file_x', kind: 'ORIGINAL_PAGE', page: 3, sha256: sha256Hex(extra), bytes: extra });
    });
    expect(v.valid).toBe(false);
    expect(v.problems.join(' ')).toContain('not recorded in any captured event');
  });

  it('does not require non-original files (signatures, derived copies) to be listed', () => {
    const sig = new Uint8Array([4, 4, 4]);
    const v = run((d) => {
      d.files.push({ id: 'file_sig', kind: 'SIGNATURE_CONSIGNEE', page: null, sha256: sha256Hex(sig), bytes: sig });
    });
    expect(v.valid).toBe(true);
  });

  it('accepts legacy fixtures without a kind field on the files', () => {
    const v = run((d) => {
      d.files = d.files.map((f) => ({ id: f.id, page: f.page, sha256: f.sha256, bytes: f.bytes }));
    });
    expect(v.valid).toBe(true);
  });

  it('skips the page cross-check when no event carries a pages list (legacy shape)', () => {
    const events = chainOf([
      { type: 'received', payload: { pages: 2 }, at: '2026-11-02T10:00:00.001Z' },
      { type: 'captured', payload: { note: 'older shape' }, at: '2026-11-02T10:00:01.001Z' },
    ]);
    const v = verifyChain({ cmrId: CMR, events, versions: [], files: buildFiles(), head: headOf(events) });
    expect(v.valid).toBe(true);
  });

  it('accepts a capture with zero pages and zero files', () => {
    const events = chainOf([{ type: 'captured', payload: { pages: [] }, at: '2026-11-02T10:00:00.001Z' }]);
    const v = verifyChain({ cmrId: CMR, events, versions: [], files: [], head: headOf(events) });
    expect(v.valid).toBe(true);
  });
});
