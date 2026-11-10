import type { PrismaClient } from '@/generated/prisma/client';
import { ApiError } from '@/lib/api/errors';
import { clientIp } from '@/lib/api/client-ip';
import { createRateLimiter } from '@/lib/api/rate-limit';
import { hashApiKey } from '@/lib/api/v1/keys';
import { prisma } from '@/lib/db';
import { log } from '@/lib/log';

export type ApiKeyIdentity = { id: string; name: string };

const MAX_TOKEN_LENGTH = 200;
const LAST_USED_INTERVAL_MS = 60_000;

// Module scope on purpose: one Render instance, so process memory is the limit store (see rate-limit.ts).
const perKeyLimiter = createRateLimiter({ limit: 120, windowMs: 60_000 });
const failedAuthLimiter = createRateLimiter({ limit: 30, windowMs: 60_000 });
const lastUsedWrites = new Map<string, number>();

function unauthenticated(): ApiError {
  // One message for every cause (missing, malformed, unknown, revoked), so a probe learns nothing.
  return new ApiError(401, 'UNAUTHENTICATED', 'A valid API key is required', undefined, {
    'WWW-Authenticate': 'Bearer',
  });
}

function rateLimited(retryAfterSeconds: number): ApiError {
  return new ApiError(429, 'RATE_LIMITED', 'Too many requests', undefined, {
    'Retry-After': String(retryAfterSeconds),
  });
}

/** `Authorization: Bearer <token>`, scheme case-insensitive. Returns null for anything else. */
function parseBearer(header: string | null): string | null {
  if (!header) return null;
  const match = /^([A-Za-z]+)[ \t]+(\S+)$/.exec(header.trim());
  if (!match || match[1]!.toLowerCase() !== 'bearer') return null;
  const token = match[2]!;
  return token.length <= MAX_TOKEN_LENGTH ? token : null;
}

/** Counts a failed authentication against the client address, when a trusted proxy supplied one. */
function failAuth(request: Request): ApiError {
  const ip = clientIp(request);
  if (ip) {
    const r = failedAuthLimiter.hit(`fail:${ip}`);
    if (!r.allowed) return rateLimited(r.retryAfterSeconds);
  }
  return unauthenticated();
}

/**
 * Bearer API-key authentication for /api/v1 (FR-API-01). Reads only the Authorization header: the
 * office session cookie is never accepted and no ambient credential exists, so no Origin check is
 * needed (T-02-37). Only the sha256 of the key is looked up (T-02-34).
 */
export async function requireApiKey(
  request: Request,
  deps: { db?: PrismaClient; now?: () => number } = {},
): Promise<ApiKeyIdentity> {
  const db = deps.db ?? prisma;
  const now = deps.now ?? Date.now;

  const token = parseBearer(request.headers.get('authorization'));
  if (!token) throw failAuth(request);

  const row = await db.apiKey.findUnique({
    where: { hash: hashApiKey(token) },
    select: { id: true, name: true, revokedAt: true },
  });
  if (!row || row.revokedAt) throw failAuth(request);

  const limit = perKeyLimiter.hit(`api:${row.id}`);
  if (!limit.allowed) throw rateLimited(limit.retryAfterSeconds);

  // lastUsedAt moves at most once a minute per key: a cheap write, outside any transaction.
  const t = now();
  const last = lastUsedWrites.get(row.id);
  if (last === undefined || t - last >= LAST_USED_INTERVAL_MS) {
    lastUsedWrites.set(row.id, t);
    try {
      await db.apiKey.update({ where: { id: row.id }, data: { lastUsedAt: new Date(t) } });
    } catch (err) {
      log.warn({ keyId: row.id, err: err instanceof Error ? err.name : 'unknown' }, 'apiKey lastUsedAt update failed');
    }
  }

  return { id: row.id, name: row.name };
}
