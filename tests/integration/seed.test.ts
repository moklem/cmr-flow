import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { requireApiKey } from '@/lib/api/v1/auth';
import { keyPrefix } from '@/lib/api/v1/keys';
import { verifyPassword } from '@/lib/auth/scrypt';
import { approveRecord } from '@/lib/cmr/review';
import { createCmr, mutate } from '@/lib/cmr/service';
import { getBoss } from '@/lib/jobs/boss';
import { createPrismaClient } from '@/lib/db';
import { parseBackofficeUsers, runSeed, hashApiKey } from '@/prisma/seed';
import { PITCH_LINK_LABEL, PITCH_ORDER_ID } from '@/prisma/seed-data/pitch-orders';
import { PLATE_PATTERN } from '@/lib/validation/rules';
import { captureInput, TEST_URL } from './helpers';

const NOW = new Date('2026-11-02T10:00:00.000Z');
const ENV = {
  BACKOFFICE_USERS: 'testclerk:clerk-pw-1:clerk,testadmin:pw:with:colons:admin',
  APP_BASE_URL: 'https://cmr.example.test/',
};

let db: PrismaClient;

beforeAll(() => {
  db = createPrismaClient(TEST_URL, 3);
});
afterAll(async () => {
  await db.$disconnect();
});

describe('seed (FND-06)', () => {
  it('is idempotent: running it twice leaves 11 orders (the ten SPEC §19 orders and the pitch order), 2 users, 1 key and one Demo dock link', async () => {
    const first = await runSeed(db, ENV, { now: NOW });
    const second = await runSeed(db, ENV, { now: NOW });

    expect(first.orders).toBe(11);
    // 1000xx: the pitch archive's orders (1002xx, SPEC 24.17) are not part of the seed.
    expect(await db.order.count({ where: { dsvOrderId: { startsWith: 'DSV-RD-2026-1000' } } })).toBe(11);
    expect(await db.officeUser.count()).toBe(2);
    expect(await db.apiKey.count()).toBe(1);
    expect(await db.captureLink.count({ where: { label: 'Demo dock' } })).toBe(1);

    // The Demo dock link is never unlimited: now plus CAPTURE_LINK_DAYS (90), renewed on every seed (D-20).
    const dock = await db.captureLink.findFirstOrThrow({ where: { label: 'Demo dock' } });
    expect(dock.expiresAt?.toISOString()).toBe(new Date(NOW.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString());

    expect(first.captureLink.created).toBe(true);
    expect(second.captureLink.created).toBe(false);
    expect(second.captureLink.token).toBe(first.captureLink.token);
    expect(first.captureLink.url).toBe(`https://cmr.example.test/s/${first.captureLink.token}`);
  });

  it('seeds the SPEC §19 orders with the fixed dates and specials', async () => {
    const orders = await db.order.findMany({ where: { dsvOrderId: { startsWith: 'DSV-RD-2026-1000' } }, orderBy: { dsvOrderId: 'asc' } });
    expect(orders.map((o) => o.dsvOrderId)).toEqual(
      Array.from({ length: 11 }, (_, i) => `DSV-RD-2026-1000${String(i + 1).padStart(2, '0')}`),
    );
    const by = (n: number) => orders.find((o) => o.dsvOrderId === `DSV-RD-2026-1000${String(n).padStart(2, '0')}`)!;

    expect(by(6).plannedPickupDate.toISOString().slice(0, 10)).toBe('2026-10-30');
    expect(by(7).plannedPickupDate.toISOString().slice(0, 10)).toBe('2026-11-16');
    expect(by(1).plannedPickupDate.toISOString()).toBe('2026-10-31T10:00:00.000Z');
    expect(by(5).consigneeAcceptsDigital).toBe(false);
    expect(by(9).dangerousGoods).toBe(true);
    expect(JSON.stringify(by(9).goods)).toContain('"unNumber":"1993"');
    expect(by(6).sender).toEqual(by(7).sender);
    expect(by(6).consignee).toEqual(by(7).consignee);

    const o2 = by(2);
    expect(o2.deliveryPlace).toMatchObject({ city: 'Poznań', postcode: '61-001', countryIso2: 'PL' });
    expect(o2.takingOverPlace).toMatchObject({ city: 'Hamburg', postcode: '20457', countryIso2: 'DE' });
    expect(o2.goods).toMatchObject([{ packages: 24, grossWeightKg: 12500 }]);
    expect(by(10).takingOverPlace).toMatchObject({ countryIso2: 'DE' });
    expect(by(10).deliveryPlace).toMatchObject({ countryIso2: 'DE' });
  });

  it('uses invented plates that match the plate rule and "Test" company names', async () => {
    const orders = await db.order.findMany({ where: { dsvOrderId: { startsWith: 'DSV-RD-2026-' } } });
    for (const o of orders) {
      expect(PLATE_PATTERN.test(o.tractorPlate ?? ''), o.dsvOrderId).toBe(true);
      expect(PLATE_PATTERN.test(o.trailerPlate ?? ''), o.dsvOrderId).toBe(true);
      // The pitch order is the documented exception to principle 7 (real shipper, quick task 261202-pit).
      if (o.dsvOrderId === PITCH_ORDER_ID) continue;
      expect((o.sender as { name: string }).name).toMatch(/Test/);
      expect((o.consignee as { name: string }).name).toMatch(/Test/);
    }
  });

  it('creates and renews the pitch capture link from PITCH_CAPTURE_TOKEN (and rejects a weak token)', async () => {
    const token = 'pitchLinkToken0123456789abcdefABCDEF-_xyz';
    const first = await runSeed(db, { ...ENV, PITCH_CAPTURE_TOKEN: token }, { now: NOW });
    expect(first.pitchLink?.url).toBe(`https://cmr.example.test/s/${token}`);
    await db.captureLink.update({ where: { token }, data: { revokedAt: new Date() } });
    await runSeed(db, { ...ENV, PITCH_CAPTURE_TOKEN: token }, { now: NOW });
    const link = await db.captureLink.findUniqueOrThrow({ where: { token } });
    expect(link.label).toBe(PITCH_LINK_LABEL);
    expect(link.orderHint).toBe(PITCH_ORDER_ID);
    expect(link.revokedAt).toBeNull();
    expect(link.expiresAt?.toISOString()).toBe(new Date(NOW.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString());
    expect(await db.captureLink.count({ where: { label: PITCH_LINK_LABEL } })).toBe(1);
    await expect(runSeed(db, { ...ENV, PITCH_CAPTURE_TOKEN: 'too-short' }, { now: NOW })).rejects.toThrow(/PITCH_CAPTURE_TOKEN/);
    expect((await runSeed(db, ENV, { now: NOW })).pitchLink).toBeUndefined();
  });

  it('stores scrypt hashes for office users and verifyPassword works (also with ":" in the password)', async () => {
    const clerk = await db.officeUser.findUniqueOrThrow({ where: { username: 'testclerk' } });
    const admin = await db.officeUser.findUniqueOrThrow({ where: { username: 'testadmin' } });
    expect(clerk.role).toBe('clerk');
    expect(admin.role).toBe('admin');
    expect(clerk.passwordHash).toMatch(/^scrypt\$16384\$/);
    expect(clerk.passwordHash).not.toContain('clerk-pw-1');
    expect(await verifyPassword('clerk-pw-1', clerk.passwordHash)).toBe(true);
    expect(await verifyPassword('wrong', clerk.passwordHash)).toBe(false);
    expect(await verifyPassword('pw:with:colons', admin.passwordHash)).toBe(true);
  });

  it('re-hashes only when the password changed', async () => {
    const before = await db.officeUser.findUniqueOrThrow({ where: { username: 'testclerk' } });
    await runSeed(db, ENV, { now: NOW });
    const same = await db.officeUser.findUniqueOrThrow({ where: { username: 'testclerk' } });
    expect(same.passwordHash).toBe(before.passwordHash);

    const res = await runSeed(db, { ...ENV, BACKOFFICE_USERS: 'testclerk:new-pw:admin' }, { now: NOW });
    expect(res.users).toEqual([{ username: 'testclerk', role: 'admin', created: false, rehashed: true }]);
    const changed = await db.officeUser.findUniqueOrThrow({ where: { username: 'testclerk' } });
    expect(changed.role).toBe('admin');
    expect(await verifyPassword('new-pw', changed.passwordHash)).toBe(true);
    expect(await db.officeUser.count()).toBe(2);
  });

  it('stores only the sha256 of the API key; a generated key is shown once', async () => {
    const key = await db.apiKey.findFirstOrThrow({ where: { name: 'demo' } });
    expect(key.hash).toMatch(/^[0-9a-f]{64}$/);
    // the first run in this file generated the key; later runs must not print another one
    const again = await runSeed(db, ENV, { now: NOW });
    expect(again.apiKey).toEqual({ created: false });
    expect(await db.apiKey.count()).toBe(1);

    const withEnv = await runSeed(db, { ...ENV, SEED_API_KEY: 'cmr_test_seed_key' }, { now: NOW });
    expect(withEnv.apiKey.generatedPlaintext).toBeUndefined();
    const updated = await db.apiKey.findFirstOrThrow({ where: { name: 'demo' } });
    expect(updated.hash).toBe(hashApiKey('cmr_test_seed_key'));
    expect(await db.apiKey.count()).toBe(1);
  });
});

describe('seed API key and podStatus backfill (plan 02-08, D-10)', () => {
  const SEED_KEY = 'cmr_seed_test_key_0123456789abcdefghij';

  it('stores the 8-character prefix of SEED_API_KEY and the demo key authenticates through requireApiKey', async () => {
    await runSeed(db, { ...ENV, SEED_API_KEY: SEED_KEY }, { now: NOW });
    const row = await db.apiKey.findFirstOrThrow({ where: { name: 'demo' } });
    expect(row.prefix).toBe(SEED_KEY.slice(0, 8));
    expect(row.prefix).toBe(keyPrefix(SEED_KEY));
    expect(row.hash).toBe(hashApiKey(SEED_KEY));

    const identity = await requireApiKey(
      new Request('http://localhost:3000/api/v1/cmrs', { headers: { authorization: `Bearer ${SEED_KEY}` } }),
      { db },
    );
    expect(identity).toEqual({ id: row.id, name: 'demo' });
  });

  it('fills a missing prefix on an existing demo key and revives a revoked one when SEED_API_KEY is set', async () => {
    await db.apiKey.updateMany({ where: { name: 'demo' }, data: { prefix: null, revokedAt: new Date() } });
    await runSeed(db, { ...ENV, SEED_API_KEY: SEED_KEY }, { now: NOW });
    const row = await db.apiKey.findFirstOrThrow({ where: { name: 'demo' } });
    expect(row.prefix).toBe(SEED_KEY.slice(0, 8));
    expect(row.revokedAt).toBeNull();
  });

  it('a second run changes nothing', async () => {
    const snapshot = async () => ({
      keys: await db.apiKey.findMany({ orderBy: { id: 'asc' }, select: { id: true, name: true, hash: true, prefix: true, revokedAt: true } }),
      orders: await db.order.findMany({ where: { dsvOrderId: { startsWith: 'DSV-RD-2026-' } }, orderBy: { dsvOrderId: 'asc' }, select: { dsvOrderId: true, podStatus: true } }),
      users: await db.officeUser.count(),
      links: await db.captureLink.count(),
    });
    await runSeed(db, { ...ENV, SEED_API_KEY: SEED_KEY }, { now: NOW });
    const before = await snapshot();
    await runSeed(db, { ...ENV, SEED_API_KEY: SEED_KEY }, { now: NOW });
    expect(await snapshot()).toEqual(before);
  });

  it('gives a linked approved delivery proof podStatus APPROVED through the seed backfill', async () => {
    await getBoss();
    const notify = vi.fn();
    try {
      const order = await db.order.findUniqueOrThrow({ where: { dsvOrderId: 'DSV-RD-2026-100001' } });
      const { record } = await createCmr(captureInput({ moment: 'DELIVERY_POD' }), { db, notify });
      await mutate(
        record.id,
        { kind: 'system', label: 'system' },
        () => ({ events: [], projection: { orderId: order.id, reviewStatus: 'NEEDS_REVIEW', flagCodes: [] } }),
        { db, notify },
      );
      await approveRecord(record.id, { username: 'seed-test-clerk' }, undefined, db);
      // simulate a record captured before Phase 2: the order never got a podStatus
      await db.order.update({ where: { id: order.id }, data: { podStatus: 'NONE' } });
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).podStatus).toBe('NONE');

      await runSeed(db, { ...ENV, SEED_API_KEY: SEED_KEY }, { now: NOW });
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).podStatus).toBe('APPROVED');

      // leave the shared test database as the other suites expect it
      await db.cmrRecord.updateMany({ where: { orderId: order.id }, data: { orderId: null } });
      await db.order.update({ where: { id: order.id }, data: { podStatus: 'NONE' } });
    } finally {
      await (await getBoss()).stop({ graceful: false });
    }
  });
});

describe('parseBackofficeUsers', () => {
  it('parses name:password:role lists and rejects bad roles', () => {
    expect(parseBackofficeUsers('a:b:clerk, c:d:admin')).toEqual([
      { username: 'a', password: 'b', role: 'clerk' },
      { username: 'c', password: 'd', role: 'admin' },
    ]);
    expect(parseBackofficeUsers('')).toEqual([]);
    expect(parseBackofficeUsers(undefined)).toEqual([]);
    expect(() => parseBackofficeUsers('a:b:boss')).toThrow(/role/);
    expect(() => parseBackofficeUsers('a:clerk')).toThrow(/name:password:role/);
  });
});
