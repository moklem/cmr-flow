import { canonicalJson, sha256Hex } from './canonical';
import { GENESIS, hashEvent } from './hash';
import type {
  ChainFailure,
  ChainHead,
  ChainVerdict,
  JsonValue,
  StoredEvent,
  StoredFile,
  StoredVersion,
} from './types';

type VersionAnchor = { seq: number; versionNo: number; dataHash: string };
type PageAnchor = { seq: number; page: number; sha256: string; bytes: number | null };

function asObject(v: JsonValue | undefined): { [key: string]: JsonValue } | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? v : null;
}

/** `version {versionNo, dataHash}` that mutate() puts into the first event of a versioned write. */
function versionAnchorOf(e: StoredEvent): VersionAnchor | null {
  const v = asObject(asObject(e.payload)?.version);
  if (!v) return null;
  const { versionNo, dataHash } = v;
  if (typeof versionNo !== 'number' || !Number.isInteger(versionNo) || typeof dataHash !== 'string') return null;
  return { seq: e.seq, versionNo, dataHash };
}

/** `pages[] {page, sha256, bytes}` of a `captured` event, or null when the event has no pages list. */
function pageAnchorsOf(e: StoredEvent): PageAnchor[] | null {
  if (e.type !== 'captured') return null;
  const pages = asObject(e.payload)?.pages;
  if (!Array.isArray(pages)) return null;
  const out: PageAnchor[] = [];
  for (const p of pages) {
    const o = asObject(p);
    if (!o || typeof o.page !== 'number' || typeof o.sha256 !== 'string') continue;
    out.push({ seq: e.seq, page: o.page, sha256: o.sha256, bytes: typeof o.bytes === 'number' ? o.bytes : null });
  }
  return out;
}

/**
 * Pure verification of one CMR's history (FR-T-03). Recomputes every hash from the stored
 * fields (read back from jsonb) so a change to any column is detected, and ties the loose rows to
 * the chain:
 *  - `head` (the CmrRecord's headSeq / headHash, when the loader supplies it) must equal the end
 *    of the events, so tail truncation, deleting all events or appending events is caught;
 *  - every stored version must match the `version` fingerprint in exactly one event, and every
 *    fingerprint must have its version row (numbers run 1..N);
 *  - the stored original pages must match the `pages` list of the `captured` event.
 * A record without versions, or whose events carry no pages list (legacy shape), has nothing to
 * compare in that area and is not flagged for it.
 */
export function verifyChain(input: {
  cmrId: string;
  events: StoredEvent[];
  versions: StoredVersion[];
  files: StoredFile[];
  head?: ChainHead | null;
}): ChainVerdict {
  const problems: string[] = [];
  const failed = new Set<ChainFailure>();
  const events = [...input.events].sort((a, b) => a.seq - b.seq);

  let brokenAtSeq: number | null = null;
  let expectedSeq = 1;
  let expectedPrev = GENESIS;

  for (const e of events) {
    const fail = (msg: string) => {
      brokenAtSeq = e.seq;
      failed.add('chain');
      problems.push(`event seq ${e.seq}: ${msg}`);
    };
    if (e.seq !== expectedSeq) {
      fail(`expected seq ${expectedSeq}, found ${e.seq}`);
      break;
    }
    if (e.prevHash !== expectedPrev) {
      fail('prevHash does not match the previous event');
      break;
    }
    let recomputed: { canonical: string; hash: string };
    try {
      recomputed = hashEvent({
        v: 1,
        cmrId: input.cmrId,
        seq: e.seq,
        type: e.type,
        actor: e.actor,
        payload: e.payload,
        at: e.at,
        prevHash: e.prevHash,
      });
    } catch (err) {
      fail(`cannot recompute hash (${err instanceof Error ? err.message : 'unknown error'})`);
      break;
    }
    if (recomputed.canonical !== e.canonical) {
      fail('stored canonical string does not match the stored fields');
      break;
    }
    if (recomputed.hash !== e.hash) {
      fail('stored hash does not match the recomputed hash');
      break;
    }
    expectedSeq += 1;
    expectedPrev = e.hash;
  }

  // Head: the events must end exactly where the record says they end.
  let headValid = true;
  if (input.head) {
    const last = events.at(-1);
    const lastSeq = last?.seq ?? 0;
    const lastHash = last?.hash ?? GENESIS;
    if (events.length !== input.head.seq || lastSeq !== input.head.seq || lastHash !== input.head.hash) {
      headValid = false;
      failed.add('head');
      problems.push(
        `chain head: record says ${input.head.seq} event(s), found ${events.length} ending at seq ${lastSeq} (events missing, removed or appended)`,
      );
    }
  }

  // Versions on their own: self-consistent and numbered 1..N.
  let versionsValid = true;
  for (const v of input.versions) {
    if (sha256Hex(v.canonical) !== v.dataHash) {
      versionsValid = false;
      failed.add('versions');
      problems.push(`version ${v.versionNo}: dataHash does not match the canonical string`);
    } else if (canonicalJson(v.data) !== v.canonical) {
      versionsValid = false;
      failed.add('versions');
      problems.push(`version ${v.versionNo}: data differs from the canonical string`);
    }
  }
  const versionNos = input.versions.map((v) => v.versionNo).sort((a, b) => a - b);
  if (versionNos.some((n, i) => n !== i + 1)) {
    versionsValid = false;
    failed.add('versions');
    problems.push(`version numbers are not 1..${versionNos.length} without gaps (found ${versionNos.join(', ')})`);
  }

  // Versions against the fingerprints carried by the events.
  const vAnchors = events.map(versionAnchorOf).filter((a): a is VersionAnchor => a !== null);
  const storedByNo = new Map<number, StoredVersion[]>();
  for (const v of input.versions) storedByNo.set(v.versionNo, [...(storedByNo.get(v.versionNo) ?? []), v]);
  const anchorsByNo = new Map<number, VersionAnchor[]>();
  for (const a of vAnchors) anchorsByNo.set(a.versionNo, [...(anchorsByNo.get(a.versionNo) ?? []), a]);
  const versionAnchorFail = (msg: string) => {
    versionsValid = false;
    failed.add('versionAnchors');
    problems.push(msg);
  };
  for (const a of vAnchors) {
    const rows = storedByNo.get(a.versionNo);
    if (!rows || rows.length === 0) {
      versionAnchorFail(`event seq ${a.seq} references version ${a.versionNo}, but that version is missing`);
    } else if (!rows.some((r) => r.dataHash === a.dataHash)) {
      versionAnchorFail(`version ${a.versionNo}: dataHash differs from the fingerprint in event seq ${a.seq}`);
    }
  }
  for (const v of input.versions) {
    const refs = anchorsByNo.get(v.versionNo) ?? [];
    if (refs.length === 0) {
      versionAnchorFail(`version ${v.versionNo} is not referenced by any event`);
    } else if (refs.length > 1) {
      versionAnchorFail(`version ${v.versionNo} is referenced by ${refs.length} events`);
    }
  }

  // Files on their own: bytes against the stored sha256.
  let filesValid = true;
  for (const f of input.files) {
    if (sha256Hex(f.bytes) !== f.sha256) {
      filesValid = false;
      failed.add('files');
      problems.push(`file ${f.id}: bytes do not match the stored sha256`);
    }
  }

  // Original pages against the `captured` event. No pages list in any event: legacy shape, skip.
  const pageLists = events.map(pageAnchorsOf).filter((l): l is PageAnchor[] => l !== null);
  if (pageLists.length > 0) {
    const pAnchors = pageLists.flat();
    const originals = input.files.filter((f) => f.kind === undefined || f.kind === 'ORIGINAL_PAGE');
    const fileAnchorFail = (msg: string) => {
      filesValid = false;
      failed.add('fileAnchors');
      problems.push(msg);
    };
    for (const a of pAnchors) {
      const candidates = originals.filter((f) => f.page === a.page);
      if (candidates.length === 0) {
        fileAnchorFail(`page ${a.page} recorded in event seq ${a.seq} has no stored file`);
      } else if (!candidates.some((f) => f.sha256 === a.sha256 && sha256Hex(f.bytes) === a.sha256)) {
        fileAnchorFail(`page ${a.page}: stored file differs from the sha256 recorded in event seq ${a.seq}`);
      } else if (a.bytes !== null && !candidates.some((f) => f.sha256 === a.sha256 && f.bytes.length === a.bytes)) {
        fileAnchorFail(`page ${a.page}: stored file size differs from the size recorded in event seq ${a.seq}`);
      }
    }
    for (const f of originals) {
      if (!pAnchors.some((a) => a.page === f.page && a.sha256 === f.sha256)) {
        fileAnchorFail(`file ${f.id} (page ${f.page ?? 'none'}) is not recorded in any captured event`);
      }
    }
  }

  const order: ChainFailure[] = ['chain', 'head', 'versions', 'versionAnchors', 'files', 'fileAnchors'];
  const failures = order.filter((f) => failed.has(f));
  return {
    valid: failures.length === 0,
    brokenAtSeq,
    versionsValid,
    filesValid,
    entries: events.length,
    headHash: events.at(-1)?.hash ?? null,
    headValid,
    anchorsValid: !failed.has('versionAnchors') && !failed.has('fileAnchors'),
    failures,
    problems,
  };
}
