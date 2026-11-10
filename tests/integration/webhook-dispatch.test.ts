import 'dotenv/config';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { dispatchDelivery, sweepDeliveries, type DispatchDeps } from '@/lib/webhooks/dispatch';
import { sendWebhook } from '@/lib/webhooks/send';
import { verifyWebhook } from '@/lib/webhooks/sign';
import { MAX_ATTEMPTS } from '@/lib/webhooks/schedule';
import { TEST_URL } from './helpers';

// FR-API-03 / D-12 / D-14: signed delivery, the fixed retry schedule, one WebhookAttempt per attempt,
// compare-and-set claim, send-time SSRF check and the sweep. NODE_ENV is "test" here, so a local
// http receiver is allowed (Pitfall 12); Playwright runs production mode and cannot test delivery.

process.env.DATABASE_URL = TEST_URL;

const db = createPrismaClient(TEST_URL, 10);
const SECRET = 'whsec_integration_test_secret';

type Seen = { headers: http.IncomingHttpHeaders; body: string };
let seen: Seen[] = [];
let handler: (req: http.IncomingMessage, res: http.ServerResponse) => void = (_req, res) => res.end('ok');
let server: http.Server;
let port = 0;

const subIds: string[] = [];
const deliveryIds: string[] = [];

async function sub(url = `http://127.0.0.1:${port}/hook`, extra: { active?: boolean; deletedAt?: Date } = {}) {
  const s = await db.webhookSubscription.create({
    data: { url, events: ['cmr.approved'], secret: SECRET, ...extra },
    select: { id: true },
  });
  subIds.push(s.id);
  return s.id;
}

async function delivery(subscriptionId: string, extra: { attempts?: number; nextAttemptAt?: Date } = {}) {
  const eventId = `evt_${randomBytes(6).toString('hex')}`;
  const body = JSON.stringify({ id: eventId, type: 'cmr.approved', occurredAt: new Date().toISOString(), data: { n: 'ü ✓' } });
  const d = await db.webhookDelivery.create({
    data: {
      subscriptionId,
      event: 'cmr.approved',
      payload: { n: 1 },
      body,
      nextAttemptAt: extra.nextAttemptAt ?? new Date(),
      attempts: extra.attempts ?? 0,
    },
    select: { id: true },
  });
  deliveryIds.push(d.id);
  return { id: d.id, body, eventId };
}

function deps(over: Partial<DispatchDeps> = {}) {
  const enqueue = vi.fn<NonNullable<DispatchDeps['enqueue']>>(async () => {});
  const d: DispatchDeps = { db, enqueue, ...over };
  return { d, enqueue };
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.push({ headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      handler(req, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});

beforeEach(() => {
  seen = [];
  handler = (_req, res) => res.end('ok');
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  await db.webhookAttempt.deleteMany({ where: { deliveryId: { in: deliveryIds } } });
  await db.webhookDelivery.deleteMany({ where: { id: { in: deliveryIds } } });
  await db.webhookSubscription.deleteMany({ where: { id: { in: subIds } } });
  await db.$disconnect();
});

describe('dispatchDelivery (FR-API-03)', () => {
  it('delivers with a verifiable signature, the documented headers and a byte-identical body', async () => {
    const s = await sub();
    const del = await delivery(s);
    const { d, enqueue } = deps();
    expect(await dispatchDelivery(del.id, 1, d)).toBe('delivered');

    expect(seen).toHaveLength(1);
    const h = seen[0]!.headers;
    expect(seen[0]!.body).toBe(del.body);
    expect(h['content-type']).toBe('application/json');
    expect(h['user-agent']).toBe('CMR-Flow-Webhook/1');
    expect(h['x-cmr-event']).toBe('cmr.approved');
    expect(h['x-cmr-event-id']).toBe(del.eventId);
    expect(h['x-cmr-delivery']).toBe(del.id);
    expect(verifyWebhook(SECRET, String(h['x-cmr-signature']), seen[0]!.body, Math.floor(Date.now() / 1000))).toBe(true);

    const row = await db.webhookDelivery.findUniqueOrThrow({ where: { id: del.id } });
    expect(row.deliveredAt).not.toBeNull();
    expect(row.lastStatus).toBe(200);
    expect(row.attempts).toBe(1);
    expect(row.lastError).toBeNull();
    const log = await db.webhookAttempt.findMany({ where: { deliveryId: del.id } });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ attemptNo: 1, status: 200, error: null });
    expect(log[0]!.durationMs).toBeGreaterThanOrEqual(0);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('a 500 is logged, schedules attempt 2 after 60 s, and the retry has a new t with the same body', async () => {
    const s = await sub();
    const del = await delivery(s);
    const t0 = new Date('2030-01-01T00:00:00.000Z');
    handler = (_req, res) => {
      res.statusCode = 500;
      res.end('x'.repeat(5000));
    };
    const first = deps({
      now: () => t0,
      send: (r) => sendWebhook({ ...r, nowS: 1_000_000 }),
    });
    expect(await dispatchDelivery(del.id, 1, first.d)).toBe('retry');
    expect(first.enqueue).toHaveBeenCalledWith(del.id, 2, 60);

    const row = await db.webhookDelivery.findUniqueOrThrow({ where: { id: del.id } });
    expect(row.lastStatus).toBe(500);
    expect(row.lastError?.startsWith('HTTP 500')).toBe(true);
    expect(row.lastError!.length).toBeLessThanOrEqual(1024);
    expect(row.nextAttemptAt?.getTime()).toBe(t0.getTime() + 60_000);
    expect(row.deliveredAt).toBeNull();
    expect(row.failedAt).toBeNull();

    handler = (_req, res) => res.end('ok');
    const second = deps({
      now: () => new Date(t0.getTime() + 60_000),
      send: (r) => sendWebhook({ ...r, nowS: 1_000_060 }),
    });
    expect(await dispatchDelivery(del.id, 2, second.d)).toBe('delivered');
    expect(seen).toHaveLength(2);
    expect(seen[1]!.body).toBe(seen[0]!.body);
    expect(seen[1]!.body).toBe(del.body);
    const t = (i: number) => /^t=(\d+),/.exec(String(seen[i]!.headers['x-cmr-signature']))![1];
    expect(t(0)).toBe('1000000');
    expect(t(1)).toBe('1000060');
    expect(seen[1]!.headers['x-cmr-signature']).not.toBe(seen[0]!.headers['x-cmr-signature']);
    expect(verifyWebhook(SECRET, String(seen[1]!.headers['x-cmr-signature']), seen[1]!.body, 1_000_060)).toBe(true);

    const log = await db.webhookAttempt.findMany({ where: { deliveryId: del.id }, orderBy: { attemptNo: 'asc' } });
    expect(log.map((a) => [a.attemptNo, a.status])).toEqual([
      [1, 500],
      [2, 200],
    ]);
  });

  it('closes the delivery as failed after attempt 7 and asks for no further attempt', async () => {
    const s = await sub();
    const del = await delivery(s);
    handler = (_req, res) => {
      res.statusCode = 503;
      res.end('down');
    };
    const { d, enqueue } = deps();
    const outcomes: string[] = [];
    for (let n = 1; n <= MAX_ATTEMPTS; n++) outcomes.push(await dispatchDelivery(del.id, n, d));
    expect(outcomes).toEqual(['retry', 'retry', 'retry', 'retry', 'retry', 'retry', 'failed']);
    expect(enqueue.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      [2, 60],
      [3, 120],
      [4, 240],
      [5, 480],
      [6, 960],
      [7, 1920],
    ]);
    const row = await db.webhookDelivery.findUniqueOrThrow({ where: { id: del.id } });
    expect(row.failedAt).not.toBeNull();
    expect(row.deliveredAt).toBeNull();
    expect(row.attempts).toBe(7);
    const log = await db.webhookAttempt.findMany({ where: { deliveryId: del.id }, orderBy: { attemptNo: 'asc' } });
    expect(log.map((a) => a.attemptNo)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // a stale job after closing does nothing
    expect(await dispatchDelivery(del.id, 8, d)).toBe('skipped');
    expect(seen).toHaveLength(7);
  });

  it('skips a duplicate or stale job (compare-and-set on attempts)', async () => {
    const s = await sub();
    const del = await delivery(s);
    const { d } = deps();
    expect(await dispatchDelivery(del.id, 1, d)).toBe('delivered');
    expect(await dispatchDelivery(del.id, 1, d)).toBe('skipped');
    expect(await dispatchDelivery(del.id, 2, d)).toBe('skipped');
    expect(seen).toHaveLength(1);
  });

  it('lets exactly one of two concurrent jobs for the same attempt send', async () => {
    const s = await sub();
    const del = await delivery(s);
    const { d } = deps();
    const results = await Promise.all([dispatchDelivery(del.id, 1, d), dispatchDelivery(del.id, 1, d)]);
    expect([...results].sort()).toEqual(['delivered', 'skipped']);
    expect(seen).toHaveLength(1);
  });

  it('closes a delivery of an inactive or soft-deleted subscription without a request', async () => {
    const off = await delivery(await sub(undefined, { active: false }));
    const gone = await delivery(await sub(undefined, { deletedAt: new Date() }));
    const { d, enqueue } = deps();
    expect(await dispatchDelivery(off.id, 1, d)).toBe('failed');
    expect(await dispatchDelivery(gone.id, 1, d)).toBe('failed');
    for (const id of [off.id, gone.id]) {
      const row = await db.webhookDelivery.findUniqueOrThrow({ where: { id } });
      expect(row.failedAt).not.toBeNull();
      expect(row.lastError).toBe('subscription inactive');
    }
    expect(seen).toHaveLength(0);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('closes a delivery whose URL is blocked at send time (SSRF_BLOCKED) and makes no request', async () => {
    for (const url of ['http://10.0.0.5/x', 'https://169.254.169.254/', 'https://192.168.1.10/hook', 'https://[::ffff:7f00:1]/hook']) {
      const del = await delivery(await sub(url));
      const { d, enqueue } = deps();
      expect(await dispatchDelivery(del.id, 1, d)).toBe('failed');
      const row = await db.webhookDelivery.findUniqueOrThrow({ where: { id: del.id } });
      expect(row.failedAt).not.toBeNull();
      expect(row.lastError).toContain('SSRF_BLOCKED');
      expect(enqueue).not.toHaveBeenCalled();
    }
    // and the loopback receiver is refused when the production rule applies
    const del = await delivery(await sub());
    const { d } = deps({ allowLocal: false });
    expect(await dispatchDelivery(del.id, 1, d)).toBe('failed');
    expect(seen).toHaveLength(0);
  });

  it('counts a 3xx as a failed attempt and does not follow the redirect', async () => {
    const del = await delivery(await sub());
    handler = (_req, res) => {
      res.statusCode = 302;
      res.setHeader('Location', `http://127.0.0.1:${port}/elsewhere`);
      res.end();
    };
    const { d, enqueue } = deps();
    expect(await dispatchDelivery(del.id, 1, d)).toBe('retry');
    expect(seen).toHaveLength(1);
    const row = await db.webhookDelivery.findUniqueOrThrow({ where: { id: del.id } });
    expect(row.lastStatus).toBe(302);
    expect(row.deliveredAt).toBeNull();
    expect(enqueue).toHaveBeenCalledWith(del.id, 2, 60);
  });

  it('cuts a hanging receiver at the timeout and records a null status', async () => {
    const del = await delivery(await sub());
    handler = () => {
      /* never answer */
    };
    const { d } = deps({ timeoutMs: 300 });
    const started = Date.now();
    expect(await dispatchDelivery(del.id, 1, d)).toBe('retry');
    expect(Date.now() - started).toBeLessThan(5000);
    const row = await db.webhookDelivery.findUniqueOrThrow({ where: { id: del.id } });
    expect(row.lastStatus).toBeNull();
    expect(row.lastError).toBe('TIMEOUT');
    const log = await db.webhookAttempt.findMany({ where: { deliveryId: del.id } });
    expect(log).toHaveLength(1);
    expect(log[0]!.status).toBeNull();
    server.closeAllConnections();
  });

  it('survives a failing enqueue: the row keeps nextAttemptAt for the sweep', async () => {
    const del = await delivery(await sub());
    handler = (_req, res) => {
      res.statusCode = 500;
      res.end('no');
    };
    const { d } = deps({
      enqueue: async () => {
        throw new Error('boss down');
      },
    });
    expect(await dispatchDelivery(del.id, 1, d)).toBe('retry');
    const row = await db.webhookDelivery.findUniqueOrThrow({ where: { id: del.id } });
    expect(row.nextAttemptAt).not.toBeNull();
    expect(row.attempts).toBe(1);
  });
});

describe('sweepDeliveries (D-14)', () => {
  it('re-enqueues overdue deliveries once, leaves fresh, delivered and failed rows alone, closes exhausted ones', async () => {
    const s = await sub();
    const base = Date.now();
    const overdue = await delivery(s, { attempts: 2, nextAttemptAt: new Date(base) });
    const fresh = await delivery(s, { attempts: 1, nextAttemptAt: new Date(base + 10 * 60_000) });
    const never = await delivery(s, { attempts: 0, nextAttemptAt: new Date(base) });
    const exhausted = await delivery(s, { attempts: MAX_ATTEMPTS, nextAttemptAt: new Date(base) });
    const done = await delivery(s, { nextAttemptAt: new Date(base) });
    await db.webhookDelivery.update({ where: { id: done.id }, data: { deliveredAt: new Date() } });
    const closed = await delivery(s, { nextAttemptAt: new Date(base) });
    await db.webhookDelivery.update({ where: { id: closed.id }, data: { failedAt: new Date() } });

    const { d, enqueue } = deps({ now: () => new Date(base + 3 * 60_000) });
    await sweepDeliveries(d);
    const calls = enqueue.mock.calls.map((c) => [c[0], c[1], c[2]]);
    expect(calls).toContainEqual([overdue.id, 3, 0]);
    expect(calls).toContainEqual([never.id, 1, 0]);
    const touched = new Set(calls.map((c) => c[0]));
    for (const id of [fresh.id, exhausted.id, done.id, closed.id]) expect(touched.has(id)).toBe(false);

    const ex = await db.webhookDelivery.findUniqueOrThrow({ where: { id: exhausted.id } });
    expect(ex.failedAt).not.toBeNull();

    // the same rows are not enqueued again by the next sweep a minute later
    const again = deps({ now: () => new Date(base + 4 * 60_000 - 30_000) });
    await sweepDeliveries(again.d);
    const againIds = new Set(again.enqueue.mock.calls.map((c) => c[0]));
    expect(againIds.has(overdue.id)).toBe(false);
    expect(againIds.has(never.id)).toBe(false);
  });
});
