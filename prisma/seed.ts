import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { generateApiKey, hashApiKey, keyPrefix } from '@/lib/api/v1/keys';
import { hashPassword, verifyPassword } from '@/lib/auth/scrypt';
import { backfillPodStatus } from '@/lib/cmr/pod-recompute';
import { newToken } from '@/lib/cmr/ids';
import { createPrismaClient } from '@/lib/db';
import type { PrismaClient } from '@/generated/prisma/client';
import { seedOrders } from './seed-data/orders';
import { PITCH_LINK_LABEL, PITCH_ORDER_ID, pitchOrders } from './seed-data/pitch-orders';

// Idempotent seed (FND-06): upserts only; it never deletes or truncates (the immutability
// triggers reject it and the history tables must survive a re-seed, RESEARCH Pitfall 4).
// Writes only Order, ApiKey, OfficeUser and CaptureLink.

export type SeedEnv = {
  BACKOFFICE_USERS?: string;
  SEED_API_KEY?: string;
  APP_BASE_URL?: string;
  /** Lifetime of the Demo dock link in days, renewed on every seed (default 90, D-20). */
  CAPTURE_LINK_DAYS?: string | number;
  /**
   * Secret token (32 to 200 URL-safe characters) of the pitch capture link. When set, the seed creates
   * or renews a link with this exact token, labelled for the pitch delivery, so the QR code can be
   * printed before anyone logs in (SPEC 24.16). Unset = no pitch link.
   */
  PITCH_CAPTURE_TOKEN?: string;
};

export type SeedResult = {
  orders: number;
  /** Plain text is only set when a key was generated in this run; it is shown once, never stored. */
  apiKey: { created: boolean; generatedPlaintext?: string };
  users: { username: string; role: 'clerk' | 'admin'; created: boolean; rehashed: boolean }[];
  captureLink: { token: string; url: string; created: boolean };
  /** The pitch capture link, when PITCH_CAPTURE_TOKEN is set. */
  pitchLink?: { url: string };
};

type Role = 'clerk' | 'admin';

/** "alice:pw:clerk,bob:pw:admin". The password may contain ":" (first part is the name, last the role). */
export function parseBackofficeUsers(value: string | undefined): { username: string; password: string; role: Role }[] {
  if (!value || value.trim() === '') return [];
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const parts = entry.split(':');
      if (parts.length < 3) throw new Error('BACKOFFICE_USERS entries must look like name:password:role');
      const username = parts[0]!.trim();
      const role = parts[parts.length - 1]!.trim();
      const password = parts.slice(1, -1).join(':');
      if (!username || !password) throw new Error('BACKOFFICE_USERS needs a name and a password');
      if (role !== 'clerk' && role !== 'admin') throw new Error(`BACKOFFICE_USERS role must be clerk or admin, got "${role}"`);
      return { username, password, role };
    });
}

// Seed and auth share one hash function (lib/api/v1/keys.ts); the re-export keeps older imports working.
export { hashApiKey } from '@/lib/api/v1/keys';

export async function runSeed(
  db: PrismaClient,
  env: SeedEnv,
  opts: { now?: Date } = {},
): Promise<SeedResult> {
  const now = opts.now ?? new Date();

  // 1. orders
  const orders = [...seedOrders(now), ...pitchOrders(now)];
  for (const o of orders) {
    const { dsvOrderId, ...rest } = o;
    await db.order.upsert({ where: { dsvOrderId }, create: { dsvOrderId, ...rest }, update: rest });
  }

  // 2. API key "demo". The non-secret prefix is stored whenever the plaintext is known.
  const existingKey = await db.apiKey.findFirst({ where: { name: 'demo' } });
  const apiKey: SeedResult['apiKey'] = { created: false };
  if (env.SEED_API_KEY) {
    const hash = hashApiKey(env.SEED_API_KEY);
    const prefix = keyPrefix(env.SEED_API_KEY);
    if (!existingKey) {
      await db.apiKey.create({ data: { name: 'demo', hash, prefix } });
      apiKey.created = true;
    } else if (existingKey.hash !== hash || existingKey.revokedAt || existingKey.prefix !== prefix) {
      await db.apiKey.update({ where: { id: existingKey.id }, data: { hash, prefix, revokedAt: null } });
    }
  } else if (!existingKey) {
    const generated = generateApiKey();
    await db.apiKey.create({ data: { name: 'demo', hash: generated.hash, prefix: generated.prefix } });
    apiKey.created = true;
    apiKey.generatedPlaintext = generated.key;
  }

  // Records captured before Phase 2 get their order's podStatus (idempotent, runs on every deploy start).
  await backfillPodStatus(db);

  // 3. office users
  const users: SeedResult['users'] = [];
  for (const u of parseBackofficeUsers(env.BACKOFFICE_USERS)) {
    const existing = await db.officeUser.findUnique({ where: { username: u.username } });
    if (!existing) {
      await db.officeUser.create({
        data: { username: u.username, passwordHash: await hashPassword(u.password), role: u.role },
      });
      users.push({ username: u.username, role: u.role, created: true, rehashed: false });
      continue;
    }
    // re-hash only when the password no longer verifies, so a re-seed does not churn the hash
    const stillValid = await verifyPassword(u.password, existing.passwordHash);
    if (!stillValid || existing.role !== u.role) {
      await db.officeUser.update({
        where: { id: existing.id },
        data: { role: u.role, ...(stillValid ? {} : { passwordHash: await hashPassword(u.password) }) },
      });
    }
    users.push({ username: u.username, role: u.role, created: false, rehashed: !stillValid });
  }

  // 4. demo capture link
  const base = (env.APP_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
  const parsedDays = Number(env.CAPTURE_LINK_DAYS);
  const linkDays = Number.isInteger(parsedDays) && parsedDays >= 1 && parsedDays <= 365 ? parsedDays : 90;
  const demoExpiry = new Date(now.getTime() + linkDays * 24 * 60 * 60 * 1000);
  let link = await db.captureLink.findFirst({ where: { label: 'Demo dock' } });
  let linkCreated = false;
  if (!link) {
    link = await db.captureLink.create({ data: { token: newToken(), label: 'Demo dock', expiresAt: demoExpiry } });
    linkCreated = true;
  } else {
    // The demo works after every reset (D-15, D-20): the Demo dock is made usable again and renewed to
    // now plus CAPTURE_LINK_DAYS on every seed, so the pitch link is always valid and never unlimited.
    link = await db.captureLink.update({ where: { token: link.token }, data: { revokedAt: null, expiresAt: demoExpiry } });
  }

  // 5. pitch capture link (SPEC 24.16): a fixed token from the environment, so the QR code exists before
  // the first login. Renewed on every seed like the Demo dock, never unlimited.
  let pitchLink: SeedResult['pitchLink'];
  const pitchToken = env.PITCH_CAPTURE_TOKEN?.trim();
  if (pitchToken) {
    if (!/^[A-Za-z0-9_-]{32,200}$/.test(pitchToken)) {
      throw new Error('PITCH_CAPTURE_TOKEN must be 32 to 200 characters of A-Z, a-z, 0-9, - and _');
    }
    const data = { label: PITCH_LINK_LABEL, orderHint: PITCH_ORDER_ID, revokedAt: null, expiresAt: demoExpiry };
    await db.captureLink.upsert({ where: { token: pitchToken }, create: { token: pitchToken, ...data }, update: data });
    pitchLink = { url: `${base}/s/${pitchToken}` };
  }

  return {
    orders: orders.length,
    apiKey,
    users,
    captureLink: { token: link.token, url: `${base}/s/${link.token}`, created: linkCreated },
    ...(pitchLink ? { pitchLink } : {}),
  };
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const db = createPrismaClient(url, 2);
  try {
    const result = await runSeed(db, {
      BACKOFFICE_USERS: process.env.BACKOFFICE_USERS,
      SEED_API_KEY: process.env.SEED_API_KEY,
      APP_BASE_URL: process.env.APP_BASE_URL,
      CAPTURE_LINK_DAYS: process.env.CAPTURE_LINK_DAYS,
      PITCH_CAPTURE_TOKEN: process.env.PITCH_CAPTURE_TOKEN,
    });
    console.log(`Seeded ${result.orders} orders.`);
    if (result.apiKey.generatedPlaintext) {
      console.log(`API key "demo" (shown once, only its hash is stored): ${result.apiKey.generatedPlaintext}`);
    } else if (result.apiKey.created) {
      console.log('API key "demo" created from SEED_API_KEY.');
    } else {
      console.log('API key "demo" already exists.');
    }
    if (result.users.length === 0) console.log('BACKOFFICE_USERS is empty: no office users seeded.');
    for (const u of result.users) {
      const state = u.created ? 'created' : u.rehashed ? 'password updated' : 'unchanged';
      console.log(`Office user ${u.username} (${u.role}): ${state}`);
    }
    console.log(`Demo capture link: ${result.captureLink.url}`);
    if (result.pitchLink) console.log(`Pitch capture link: ${result.pitchLink.url}`);
  } finally {
    await db.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
