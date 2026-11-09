import type { ChainHead, ChainVerdict, JsonValue, StoredEvent, StoredFile, StoredVersion } from '@/lib/audit/types';
import { verifyChain } from '@/lib/audit/chain';
import { prisma } from '@/lib/db';
import type { PrismaClient } from '@/generated/prisma/client';
import { storage } from '@/lib/storage';

type ChainInput = {
  cmrId: string;
  events: StoredEvent[];
  versions: StoredVersion[];
  files: StoredFile[];
  /** null only when the record row does not exist (callers always hold an existing id). */
  head: ChainHead | null;
};

/**
 * Read-only: load everything verifyChain needs for one record, including the record head
 * (headSeq / headHash) that the events are checked against. The rows are read in one repeatable
 * read snapshot so a write that lands between the reads cannot look like a truncated chain.
 * Reads the bytes of every file.
 */
export async function loadChainInput(cmrId: string, db: PrismaClient = prisma): Promise<ChainInput> {
  const [record, events, versions, files] = await db.$transaction(
    [
      db.cmrRecord.findUnique({ where: { id: cmrId }, select: { headSeq: true, headHash: true } }),
      db.auditEvent.findMany({ where: { cmrId }, orderBy: { seq: 'asc' } }),
      db.cmrVersion.findMany({ where: { cmrId }, orderBy: { versionNo: 'asc' } }),
      db.fileRef.findMany({
        where: { cmrId },
        orderBy: [{ page: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, kind: true, page: true, sha256: true, blobId: true },
      }),
    ],
    { isolationLevel: 'RepeatableRead' },
  );

  const storedFiles: StoredFile[] = [];
  for (const f of files) {
    storedFiles.push({
      id: f.id,
      kind: f.kind,
      page: f.page,
      sha256: f.sha256,
      bytes: await storage.get(f.blobId, db),
    });
  }

  return {
    cmrId,
    events: events.map((e) => ({
      v: 1 as const,
      cmrId: e.cmrId,
      seq: e.seq,
      type: e.type,
      actor: e.actor as StoredEvent['actor'],
      payload: e.payload as JsonValue,
      at: e.at.toISOString(),
      prevHash: e.prevHash,
      hash: e.hash,
      canonical: e.canonical,
    })),
    versions: versions.map((v) => ({
      versionNo: v.versionNo,
      data: v.data as JsonValue,
      dataHash: v.dataHash,
      canonical: v.canonical,
    })),
    files: storedFiles,
    head: record ? { seq: record.headSeq, hash: record.headHash } : null,
  };
}

export async function verifyRecord(cmrId: string, db: PrismaClient = prisma): Promise<ChainVerdict> {
  return verifyChain(await loadChainInput(cmrId, db));
}
