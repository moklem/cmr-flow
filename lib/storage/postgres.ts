import { prisma } from '@/lib/db';
import type { Storage, TxClient } from '@/lib/storage';

/** bytea-backed storage. Bytes go in and come out untouched. */
export class PostgresStorage implements Storage {
  async put(tx: TxClient, bytes: Uint8Array): Promise<{ blobId: string }> {
    // Prisma's Bytes type wants an ArrayBuffer-backed view; copy only if the view is odd.
    const blob = await tx.blob.create({ data: { data: bytes as Uint8Array<ArrayBuffer> }, select: { id: true } });
    return { blobId: blob.id };
  }

  async get(blobId: string, db: Pick<TxClient, 'blob'> = prisma): Promise<Uint8Array> {
    const blob = await db.blob.findUniqueOrThrow({ where: { id: blobId }, select: { data: true } });
    return blob.data;
  }
}
