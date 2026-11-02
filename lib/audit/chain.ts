import { canonicalJson, sha256Hex } from './canonical';
import { GENESIS, hashEvent } from './hash';
import type { ChainVerdict, StoredEvent, StoredFile, StoredVersion } from './types';

/**
 * Pure verification of one CMR's history (FR-T-03). Recomputes every hash from the stored
 * fields (read back from jsonb) so a change to any column is detected.
 */
export function verifyChain(input: {
  cmrId: string;
  events: StoredEvent[];
  versions: StoredVersion[];
  files: StoredFile[];
}): ChainVerdict {
  const problems: string[] = [];
  const events = [...input.events].sort((a, b) => a.seq - b.seq);

  let brokenAtSeq: number | null = null;
  let expectedSeq = 1;
  let expectedPrev = GENESIS;

  for (const e of events) {
    const fail = (msg: string) => {
      brokenAtSeq = e.seq;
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

  let versionsValid = true;
  for (const v of input.versions) {
    if (sha256Hex(v.canonical) !== v.dataHash) {
      versionsValid = false;
      problems.push(`version ${v.versionNo}: dataHash does not match the canonical string`);
    } else if (canonicalJson(v.data) !== v.canonical) {
      versionsValid = false;
      problems.push(`version ${v.versionNo}: data differs from the canonical string`);
    }
  }

  let filesValid = true;
  for (const f of input.files) {
    if (sha256Hex(f.bytes) !== f.sha256) {
      filesValid = false;
      problems.push(`file ${f.id}: bytes do not match the stored sha256`);
    }
  }

  const chainValid = brokenAtSeq === null;
  return {
    valid: chainValid && versionsValid && filesValid,
    brokenAtSeq,
    versionsValid,
    filesValid,
    entries: events.length,
    headHash: events.at(-1)?.hash ?? null,
    problems,
  };
}
