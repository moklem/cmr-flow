import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { verifyPassword } from '@/lib/auth/scrypt';
import { createPrismaClient } from '@/lib/db';
import { parseBackofficeUsers, runSeed, hashApiKey } from '@/prisma/seed';
import { PLATE_PATTERN } from '@/lib/validation/rules';
import { TEST_URL } from './helpers';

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
  it('is idempotent: running it twice leaves 10 orders, 2 users, 1 key and one Demo dock link', async () => {
    const first = await runSeed(db, ENV, { now: NOW });
    const second = await runSeed(db, ENV, { now: NOW });

    expect(first.orders).toBe(10);
    expect(await db.order.count()).toBe(10);
    expect(await db.officeUser.count()).toBe(2);
    expect(await db.apiKey.count()).toBe(1);
    expect(await db.captureLink.count({ where: { label: 'Demo dock' } })).toBe(1);

    expect(first.captureLink.created).toBe(true);
    expect(second.captureLink.created).toBe(false);
    expect(second.captureLink.token).toBe(first.captureLink.token);
    expect(first.captureLink.url).toBe(`https://cmr.example.test/s/${first.captureLink.token}`);
  });

  it('seeds the SPEC §19 orders with the fixed dates and specials', async () => {
    const orders = await db.order.findMany({ orderBy: { dsvOrderId: 'asc' } });
    expect(orders.map((o) => o.dsvOrderId)).toEqual(
      Array.from({ length: 10 }, (_, i) => `DSV-RD-2026-1000${String(i + 1).padStart(2, '0')}`),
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
    const orders = await db.order.findMany();
    for (const o of orders) {
      expect(PLATE_PATTERN.test(o.tractorPlate ?? ''), o.dsvOrderId).toBe(true);
      expect(PLATE_PATTERN.test(o.trailerPlate ?? ''), o.dsvOrderId).toBe(true);
      expect((o.sender as { name: string }).name).toMatch(/Test/);
      expect((o.consignee as { name: string }).name).toMatch(/Test/);
    }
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
