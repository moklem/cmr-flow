import type { Prisma } from '@/generated/prisma/client';
import { PostgresStorage } from '@/lib/storage/postgres';

export type TxClient = Prisma.TransactionClient;

/**
 * Binary storage behind an interface so files can move to S3 later. Originals are stored exactly
 * as received and are never transformed (D-10, FND-03).
 */
export interface Storage {
  put(tx: TxClient, bytes: Uint8Array): Promise<{ blobId: string }>;
  get(blobId: string, db?: Pick<TxClient, 'blob'>): Promise<Uint8Array>;
}

export const storage: Storage = new PostgresStorage();
