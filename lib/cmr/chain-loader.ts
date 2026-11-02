import type { ChainVerdict, JsonValue, StoredEvent, StoredFile, StoredVersion } from '@/lib/audit/types';
import { verifyChain } from '@/lib/audit/chain';
import { prisma } from '@/lib/db';
import type { PrismaClient } from '@/generated/prisma/client';
import { storage } from '@/lib/storage';

type ChainInput = { cmrId: string; events: StoredEvent[]; versions: StoredVersion[]; files: StoredFile[] };

/** Read-only: load everything verifyChain needs for one record. Reads bytes of every file. */
export async function loadChainInput(cmrId: string, db: PrismaClient = prisma): Promise<ChainInput> {
  const [events, versions, files] = await Promise.all([
    db.auditEvent.findMany({ where: { cmrId }, orderBy: { seq: 'asc' } }),
    db.cmrVersion.findMany({ where: { cmrId }, orderBy: { versionNo: 'asc' } }),
    db.fileRef.findMany({
      where: { cmrId },
      orderBy: [{ page: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, page: true, sha256: true, blobId: true },
    }),
  ]);

  const storedFiles: StoredFile[] = [];
  for (const f of files) {
    storedFiles.push({ id: f.id, page: f.page, sha256: f.sha256, bytes: await storage.get(f.blobId, db) });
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
  };
}

export async function verifyRecord(cmrId: string, db: PrismaClient = prisma): Promise<ChainVerdict> {
  return verifyChain(await loadChainInput(cmrId, db));
}
