import type { PrismaClient } from '@/generated/prisma/client';
import { ApiError } from '@/lib/api/errors';
import { generateApiKey } from '@/lib/api/v1/keys';
import { prisma } from '@/lib/db';
import { log } from '@/lib/log';

/**
 * API key administration for the admin page (D-10, FR-API-01). Only the sha256 and an 8 character
 * prefix are stored; the plaintext exists only in the return value of createApiKey. Nothing here
 * logs a key or a hash.
 */

export const MAX_ACTIVE_API_KEYS = 20;
export const API_KEY_NAME_MAX = 60;

export type ApiKeyView = {
  id: string;
  name: string;
  prefix: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

export async function createApiKey(
  input: { name: string },
  db: PrismaClient = prisma,
): Promise<{ id: string; name: string; prefix: string; key: string }> {
  const name = (input.name ?? '').trim();
  if (name.length < 1 || name.length > API_KEY_NAME_MAX) {
    throw new ApiError(422, 'VALIDATION_ERROR', `The name must be 1 to ${API_KEY_NAME_MAX} characters`);
  }
  const generated = generateApiKey();
  const row = await db.$transaction(async (tx) => {
    // serialise creators so the cap cannot be exceeded by parallel requests
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('api_keys'))`;
    const active = await tx.apiKey.count({ where: { revokedAt: null } });
    if (active >= MAX_ACTIVE_API_KEYS) {
      throw new ApiError(422, 'LIMIT_REACHED', `At most ${MAX_ACTIVE_API_KEYS} active API keys are allowed`);
    }
    return tx.apiKey.create({
      data: { name, hash: generated.hash, prefix: generated.prefix },
      select: { id: true, name: true },
    });
  });
  log.info({ id: row.id, name: row.name }, 'api key created');
  return { id: row.id, name: row.name, prefix: generated.prefix, key: generated.key };
}

/** Sets `revokedAt` once; a second call keeps the first timestamp. A revoked key is refused at once by requireApiKey. */
export async function revokeApiKey(
  id: string,
  db: PrismaClient = prisma,
): Promise<{ id: string; name: string; revokedAt: string }> {
  await db.apiKey.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
  const row = await db.apiKey.findUnique({ where: { id }, select: { id: true, name: true, revokedAt: true } });
  if (!row || !row.revokedAt) throw new ApiError(404, 'NOT_FOUND', 'API key not found');
  log.info({ id: row.id, name: row.name }, 'api key revoked');
  return { id: row.id, name: row.name, revokedAt: row.revokedAt.toISOString() };
}

/** Newest first. Never selects the hash. */
export async function listApiKeys(db: PrismaClient = prisma): Promise<ApiKeyView[]> {
  const rows = await db.apiKey.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    select: { id: true, name: true, prefix: true, createdAt: true, lastUsedAt: true, revokedAt: true },
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    prefix: r.prefix,
    createdAt: r.createdAt.toISOString(),
    lastUsedAt: r.lastUsedAt ? r.lastUsedAt.toISOString() : null,
    revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
  }));
}
