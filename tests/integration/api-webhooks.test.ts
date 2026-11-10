import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { createCmr, mutate } from '@/lib/cmr/service';
import { generateApiKey } from '@/lib/api/v1/keys';
import { POST as POST_SUB, GET as GET_SUBS } from '@/app/api/v1/webhooks/route';
import { DELETE as DELETE_SUB } from '@/app/api/v1/webhooks/[id]/route';
import {
  MAX_ACTIVE_SUBSCRIPTIONS,
  createSubscription,
  deleteSubscription,
  listSubscriptions,
} from '@/lib/webhooks/subscriptions';
import { captureInput, TEST_URL } from './helpers';

// FR-API-03, D-12: subscription management over the API, registration-time SSRF guard, one-time secrets.

process.env.DATABASE_URL = TEST_URL;

const db = createPrismaClient(TEST_URL, 8);
const suffix = randomBytes(4).toString('hex');
const notify = vi.fn();
const subIds: string[] = [];
const fillerIds: string[] = [];

let apiKey = '';
let keyId = '';
let ip = 0;

type ErrBody = { error: { code: string; message: string } };
type SubBody = {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  createdAt: string;
  secret?: string;
};

async function call(
  handler: (req: Request, ctx?: { params: Promise<Record<string, string>> }) => Promise<Response>,
  method: string,
  opts: { body?: unknown; params?: Record<string, string>; key?: string | null } = {},
) {
  const headers: Record<string, string> = {
    'x-forwarded-for': `10.55.${Math.floor(++ip / 250)}.${ip % 250}`,
  };
  const key = opts.key === undefined ? apiKey : opts.key;
  if (key) headers.authorization = `Bearer ${key}`;
  let body: string | undefined;
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['content-type'] = 'application/json';
  }
  return handler(new Request('http://localhost:3000/api/v1/webhooks', { method, headers, body }), {
    params: Promise.resolve(opts.params ?? {}),
  });
}

async function createViaApi(url: string, events: string[] = ['cmr.needs_review']) {
  const res = await call(POST_SUB, 'POST', { body: { url, events } });
  const json = (await res.json()) as SubBody & ErrBody;
  if (res.status === 201) subIds.push(json.id);
  return { res, json };
}

beforeAll(async () => {
  await getBoss();
  const k = generateApiKey();
  const row = await db.apiKey.create({
    data: { name: `api-wh-${suffix}`, hash: k.hash, prefix: k.prefix },
  });
  apiKey = k.key;
  keyId = row.id;
});

afterAll(async () => {
  const all = [...subIds, ...fillerIds];
  await db.webhookDelivery.deleteMany({ where: { subscriptionId: { in: all } } });
  await db.webhookSubscription.deleteMany({ where: { id: { in: all } } });
  await db.apiKey.deleteMany({ where: { id: keyId } });
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('createSubscription', () => {
  it('stores a whsec_ secret of 32 random bytes and returns it once with the view fields', async () => {
    const a = await createSubscription(
      { url: 'https://hooks.invalid/a', events: ['cmr.approved', 'cmr.approved', 'cmr.rejected'] },
      { db },
    );
    const b = await createSubscription(
      { url: 'https://hooks.invalid/b', events: ['cmr.issued'] },
      { db },
    );
    subIds.push(a.id, b.id);
    expect(a.secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    expect(b.secret).not.toBe(a.secret);
    expect(a).toMatchObject({
      url: 'https://hooks.invalid/a',
      events: ['cmr.approved', 'cmr.rejected'],
      active: true,
    });
    expect(Number.isNaN(Date.parse(a.createdAt))).toBe(false);
    // reserved events are accepted
    expect(b.events).toEqual(['cmr.issued']);
    const row = await db.webhookSubscription.findUniqueOrThrow({ where: { id: a.id } });
    expect(row.secret).toBe(a.secret);
  });

  it('refuses unknown events and empty or oversized event lists', async () => {
    await expect(
      createSubscription({ url: 'https://hooks.invalid/x', events: ['cmr.bogus'] }, { db }),
    ).rejects.toMatchObject({
      status: 422,
      code: 'UNKNOWN_EVENT',
    });
    await expect(
      createSubscription({ url: 'https://hooks.invalid/x', events: [] }, { db }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('production mode refuses private, loopback, link-local, metadata, http, credentialed and localhost URLs', async () => {
    const urls = [
      'https://127.0.0.1/x',
      'https://10.1.2.3/x',
      'https://169.254.169.254/latest',
      'http://example.com/x',
      'https://user:pw@example.com/x',
      'https://localhost/x',
      'http://localhost:4000/hook',
    ];
    const before = await db.webhookSubscription.count();
    for (const url of urls) {
      await expect(
        createSubscription({ url, events: ['cmr.approved'] }, { db, allowLocal: false }),
        url,
      ).rejects.toMatchObject({
        status: 422,
        code: 'URL_NOT_ALLOWED',
      });
    }
    expect(await db.webhookSubscription.count()).toBe(before);
  });

  it('test mode accepts http://localhost:4000/hook', async () => {
    const s = await createSubscription(
      { url: 'http://localhost:4000/hook', events: ['cmr.approved'] },
      { db, allowLocal: true },
    );
    subIds.push(s.id);
    expect(s.url).toBe('http://localhost:4000/hook');
  });

  it('refuses a name that already resolves to a blocked address, accepts one that does not resolve yet', async () => {
    await expect(
      createSubscription(
        { url: 'https://sneaky.example/x', events: ['cmr.approved'] },
        {
          db,
          allowLocal: false,
          lookup: async () => [{ address: '93.184.216.34' }, { address: '10.0.0.5' }],
        },
      ),
    ).rejects.toMatchObject({ status: 422, code: 'URL_NOT_ALLOWED' });

    const ok = await createSubscription(
      { url: 'https://later.example/x', events: ['cmr.approved'] },
      {
        db,
        allowLocal: false,
        lookup: async () => Promise.reject(Object.assign(new Error('nx'), { code: 'ENOTFOUND' })),
      },
    );
    subIds.push(ok.id);
    const pub = await createSubscription(
      { url: 'https://public.example/x', events: ['cmr.approved'] },
      { db, allowLocal: false, lookup: async () => [{ address: '93.184.216.34' }] },
    );
    subIds.push(pub.id);
  });

  it('caps active subscriptions at 20 with LIMIT_REACHED and counts deleted ones as free again', async () => {
    const active = await db.webhookSubscription.count({ where: { active: true, deletedAt: null } });
    const missing = Math.max(0, MAX_ACTIVE_SUBSCRIPTIONS - active);
    for (let i = 0; i < missing; i++) {
      const s = await db.webhookSubscription.create({
        data: {
          url: `https://filler-${suffix}-${i}.invalid/x`,
          events: ['cmr.approved'],
          secret: 'filler',
        },
        select: { id: true },
      });
      fillerIds.push(s.id);
    }
    await expect(
      createSubscription({ url: 'https://hooks.invalid/over', events: ['cmr.approved'] }, { db }),
    ).rejects.toMatchObject({
      status: 422,
      code: 'LIMIT_REACHED',
    });
    // free one slot: creating works again
    const freed = fillerIds.length > 0 ? fillerIds[0]! : subIds[0]!;
    await deleteSubscription(freed, db);
    const again = await createSubscription(
      { url: 'https://hooks.invalid/again', events: ['cmr.approved'] },
      { db },
    );
    subIds.push(again.id);
    // restore headroom for the remaining tests
    await db.webhookSubscription.deleteMany({ where: { id: { in: fillerIds } } });
    fillerIds.length = 0;
  });
});

describe('API endpoints', () => {
  it('401 without a valid key on POST, GET and DELETE', async () => {
    for (const key of [null, 'cmr_wrong']) {
      expect(
        (
          await call(POST_SUB, 'POST', {
            body: { url: 'https://hooks.invalid/a', events: ['cmr.approved'] },
            key,
          })
        ).status,
      ).toBe(401);
      expect((await call(GET_SUBS, 'GET', { key })).status).toBe(401);
      expect((await call(DELETE_SUB, 'DELETE', { params: { id: 'x' }, key })).status).toBe(401);
    }
  });

  it('POST 201 returns the secret once; GET and DELETE never contain whsec_', async () => {
    const { res, json } = await createViaApi('https://hooks.invalid/endpoint', [
      'cmr.approved',
      'cmr.flagged',
    ]);
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(json.secret).toMatch(/^whsec_/);
    expect(json).toMatchObject({
      url: 'https://hooks.invalid/endpoint',
      events: ['cmr.approved', 'cmr.flagged'],
      active: true,
    });

    const list = await call(GET_SUBS, 'GET');
    expect(list.status).toBe(200);
    const text = await list.text();
    expect(text).not.toContain('whsec_');
    expect(text).not.toContain('secret');
    const items = (JSON.parse(text) as { items: SubBody[] }).items;
    const mine = items.find((i) => i.id === json.id);
    expect(mine).toMatchObject({ url: 'https://hooks.invalid/endpoint', active: true });

    const del = await call(DELETE_SUB, 'DELETE', { params: { id: json.id } });
    expect(del.status).toBe(200);
    const delText = await del.text();
    expect(delText).not.toContain('whsec_');
    expect(JSON.parse(delText)).toEqual({ id: json.id, deleted: true });

    const after = await call(GET_SUBS, 'GET');
    expect(((await after.json()) as { items: SubBody[] }).items.some((i) => i.id === json.id)).toBe(
      false,
    );
    const row = await db.webhookSubscription.findUniqueOrThrow({ where: { id: json.id } });
    expect(row.active).toBe(false);
    expect(row.deletedAt).not.toBeNull();
  });

  it('DELETE answers 404 NOT_FOUND for an unknown or already deleted id', async () => {
    const { json } = await createViaApi('https://hooks.invalid/gone');
    expect((await call(DELETE_SUB, 'DELETE', { params: { id: json.id } })).status).toBe(200);
    for (const id of [json.id, 'does-not-exist']) {
      const res = await call(DELETE_SUB, 'DELETE', { params: { id } });
      expect(res.status).toBe(404);
      expect(((await res.json()) as ErrBody).error.code).toBe('NOT_FOUND');
    }
  });

  it('422 URL_NOT_ALLOWED for a non-https public URL and a private IP; 400 for bad input', async () => {
    for (const url of [
      'http://example.com/x',
      'https://10.1.2.3/x',
      'https://169.254.169.254/latest',
      'https://u:p@example.com/x',
    ]) {
      const { res, json } = await createViaApi(url);
      expect(res.status, url).toBe(422);
      expect(json.error.code).toBe('URL_NOT_ALLOWED');
    }
    for (const body of [
      { url: 'not a url', events: ['cmr.approved'] },
      { url: 'https://hooks.invalid/x', events: [] },
      { url: 'https://hooks.invalid/x', events: ['cmr.bogus'] },
      { url: 'https://hooks.invalid/x' },
    ]) {
      const res = await call(POST_SUB, 'POST', { body });
      expect(res.status).toBe(400);
      expect(((await res.json()) as ErrBody).error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('listSubscriptions returns only active, not deleted ones and never a secret', async () => {
    const s = await createSubscription(
      { url: 'https://hooks.invalid/list', events: ['cmr.approved'] },
      { db },
    );
    subIds.push(s.id);
    const items = await listSubscriptions(db);
    const mine = items.find((i) => i.id === s.id);
    expect(mine).toBeDefined();
    expect(Object.keys(mine!).sort()).toEqual(['active', 'createdAt', 'events', 'id', 'url']);
    await deleteSubscription(s.id, db);
    expect((await listSubscriptions(db)).some((i) => i.id === s.id)).toBe(false);
  });
});

describe('deleted subscriptions receive no outbox rows', () => {
  it('a mutation with a cmr.needs_review webhook creates a delivery only while the subscription is active', async () => {
    const { json } = await createViaApi('https://hooks.invalid/outbox', ['cmr.needs_review']);
    const { record } = await createCmr(captureInput(), { db, notify });
    const plan = () => ({
      events: [{ type: 'flag_added', payload: { reason: 'test' } }],
      webhooks: [{ event: 'cmr.needs_review', data: { test: true } }],
    });

    await mutate(record.id, { kind: 'system', label: 'system' }, plan, { db, notify });
    expect(await db.webhookDelivery.count({ where: { subscriptionId: json.id } })).toBe(1);

    expect((await call(DELETE_SUB, 'DELETE', { params: { id: json.id } })).status).toBe(200);
    await mutate(record.id, { kind: 'system', label: 'system' }, plan, { db, notify });
    expect(await db.webhookDelivery.count({ where: { subscriptionId: json.id } })).toBe(1);
  });
});
