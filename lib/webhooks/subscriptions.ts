import { randomBytes } from 'node:crypto';
import dns from 'node:dns';
import type { PrismaClient } from '@/generated/prisma/client';
import { ApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/db';
import { EVENT_TYPES, isEventType } from '@/lib/webhooks/events';
import { checkWebhookUrl, isBlockedIp } from '@/lib/webhooks/ssrf';

/**
 * Webhook subscription management (FR-API-03, D-12), shared by the REST endpoints and the admin
 * page. This module owns validation: the URL passes the same SSRF classification as the dispatcher
 * (checkWebhookUrl) at registration; the send-time check stays authoritative because DNS can change.
 *
 * Secret storage: the HMAC key must be available to sign every delivery, so the secret is stored in
 * plaintext (hashing is impossible here). It is returned exactly once, by createSubscription, and is
 * never part of a list or delete result. Anyone with database access can read it (documented in plan 16).
 */

export const MAX_ACTIVE_SUBSCRIPTIONS = 20;
export const MAX_EVENTS_PER_SUBSCRIPTION = EVENT_TYPES.length;
const DNS_TIMEOUT_MS = 3000;

export type SubscriptionView = {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  createdAt: string;
};
export type CreatedSubscription = SubscriptionView & { secret: string };

type LookupAll = (hostname: string) => Promise<{ address: string }[]>;

export type SubscriptionDeps = {
  db?: PrismaClient;
  /** Raw NODE_ENV on purpose: the env schema defaults an unset NODE_ENV to development (SPEC 24.10 WR-08). */
  allowLocal?: boolean;
  /** Injectable resolver for tests; defaults to dns.lookup with all addresses. */
  lookup?: LookupAll;
};

const defaultAllowLocal = (): boolean =>
  process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';

const defaultLookup: LookupAll = (hostname) => dns.promises.lookup(hostname, { all: true });

const view = (s: {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  createdAt: Date;
}): SubscriptionView => ({
  id: s.id,
  url: s.url,
  events: s.events,
  active: s.active,
  createdAt: s.createdAt.toISOString(),
});

function urlNotAllowed(reason: string): ApiError {
  return new ApiError(422, 'URL_NOT_ALLOWED', reason);
}

/**
 * Resolve a hostname once and refuse a name that already points at a blocked address. A name that
 * does not resolve (yet), or a lookup that is slow, is accepted: the send-time check decides.
 */
async function assertResolvesPublic(host: string, lookup: LookupAll): Promise<void> {
  let addrs: { address: string }[];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    addrs = await Promise.race([
      lookup(host),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), DNS_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return;
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (addrs.some((a) => isBlockedIp(a.address)))
    throw urlNotAllowed('Host resolves to a non-public address');
}

export async function createSubscription(
  input: { url: string; events: string[] },
  deps: SubscriptionDeps = {},
): Promise<CreatedSubscription> {
  const db = deps.db ?? prisma;
  const allowLocal = deps.allowLocal ?? defaultAllowLocal();

  const events = [...new Set(input.events)];
  if (events.length < 1 || events.length > MAX_EVENTS_PER_SUBSCRIPTION) {
    throw new ApiError(
      422,
      'VALIDATION_ERROR',
      `Between 1 and ${MAX_EVENTS_PER_SUBSCRIPTION} events are required`,
    );
  }
  const unknown = events.filter((e) => !isEventType(e));
  if (unknown.length > 0) {
    throw new ApiError(422, 'UNKNOWN_EVENT', 'Unknown event type', { events: unknown });
  }

  const check = checkWebhookUrl(input.url, { allowLocal });
  if (!check.ok) throw urlNotAllowed(check.reason);
  const host = check.url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  const isLocalName =
    allowLocal && (host === 'localhost' || host === '127.0.0.1' || host === '::1');
  const isIpLiteral = /^[0-9.]+$/.test(host) || host.includes(':');
  if (!isLocalName && !isIpLiteral) await assertResolvesPublic(host, deps.lookup ?? defaultLookup);

  const secret = `whsec_${randomBytes(32).toString('base64url')}`;
  const created = await db.$transaction(async (tx) => {
    // serialise creators so the cap cannot be exceeded by parallel requests
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('webhook_subscriptions'))`;
    const active = await tx.webhookSubscription.count({ where: { active: true, deletedAt: null } });
    if (active >= MAX_ACTIVE_SUBSCRIPTIONS) {
      throw new ApiError(
        422,
        'LIMIT_REACHED',
        `At most ${MAX_ACTIVE_SUBSCRIPTIONS} active subscriptions are allowed`,
      );
    }
    return tx.webhookSubscription.create({
      data: { url: check.url.toString(), events, secret },
      select: { id: true, url: true, events: true, active: true, createdAt: true },
    });
  });
  return { ...view(created), secret };
}

/** Active, not deleted subscriptions, oldest first. The secret is never selected. */
export async function listSubscriptions(db: PrismaClient = prisma): Promise<SubscriptionView[]> {
  const rows = await db.webhookSubscription.findMany({
    where: { active: true, deletedAt: null },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, url: true, events: true, active: true, createdAt: true },
  });
  return rows.map(view);
}

/** Soft delete: active false and deletedAt set, so the delivery log stays joinable. */
export async function deleteSubscription(
  id: string,
  db: PrismaClient = prisma,
): Promise<{ id: string; deleted: true }> {
  const res = await db.webhookSubscription.updateMany({
    where: { id, deletedAt: null },
    data: { active: false, deletedAt: new Date() },
  });
  if (res.count === 0) throw new ApiError(404, 'NOT_FOUND', 'Webhook subscription not found');
  return { id, deleted: true };
}
