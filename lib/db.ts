import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';
import { env } from '@/lib/env';

declare global {
  var __prisma: PrismaClient | undefined;
}

export function createPrismaClient(url: string, max = 10): PrismaClient {
  const adapter = new PrismaPg({ connectionString: url, max });
  return new PrismaClient({ adapter });
}

function getPrisma(): PrismaClient {
  // Cached on globalThis so HMR and separate module graphs never leak extra pools.
  globalThis.__prisma ??= createPrismaClient(env.DATABASE_URL);
  return globalThis.__prisma;
}

/**
 * Lazy singleton: the client is created on first use, so importing this module during
 * `next build` does not require DATABASE_URL.
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = getPrisma();
    const value = Reflect.get(client, prop, client) as unknown;
    return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(client) : value;
  },
});
