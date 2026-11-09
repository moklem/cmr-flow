import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '@/lib/audit/canonical';
import { createPrismaClient, prisma } from '@/lib/db';
import { log } from '@/lib/log';
import { getBoss } from '@/lib/jobs/boss';
import { purgeContacts } from '@/lib/jobs/handlers/contact-purge';
import { loadCaptureStatus } from '@/lib/cmr/capture-status';
import { createCmr } from '@/lib/cmr/service';
import { loadDriverContactForRecord } from '@/lib/office/driver-contact';
import { captureInput } from './helpers';
import { POST as POST_CAPTURE } from '@/app/api/internal/captures/route';
import { POST as POST_CONTACT } from '@/app/api/internal/driver-contact/route';

const url = process.env.TEST_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_test';
// The route handlers use the lazy singletons, which read DATABASE_URL.
process.env.DATABASE_URL = url;
const db = createPrismaClient(url, 5);

const TOKEN = 'contact-test-capture-token-' + randomBytes(8).toString('hex');
const PHONE = '+491701234567';
const PHONE_DIGITS = '491701234567';
const EMAIL = 'driver@example.com';

let jpeg: Uint8Array;

async function capture(deviceId: string): Promise<{ publicId: string; statusToken: string }> {
  const fd = new FormData();
  const fields: Record<string, string> = {
    captureKey: randomUUID(),
    captureToken: TOKEN,
    moment: 'delivery_pod',
    actorName: 'Contact Tester',
    deviceId,
    locale: 'en',
    qualityOverrides: '[]',
    attestation: JSON.stringify({
      qualityOk: true,
      signed: true,
      moment: 'delivery_pod',
      at: '2026-11-04T10:00:00.000Z',
    }),
  };
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append('pageSha256', sha256Hex(jpeg));
  fd.append(
    'pages',
    new File([jpeg as Uint8Array<ArrayBuffer>], 'page.jpg', { type: 'image/jpeg' }),
  );
  const r = new Response(fd);
  const buf = await r.arrayBuffer();
  const res = await POST_CAPTURE(
    new Request('http://localhost/api/internal/captures', {
      method: 'POST',
      body: buf,
      headers: {
        'content-type': r.headers.get('content-type') ?? '',
        'content-length': String(buf.byteLength),
        'x-capture-token': TOKEN,
      },
    }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as { publicId: string; statusToken: string };
}

function contactRequest(
  body: unknown,
  headers: Record<string, string> = { 'content-type': 'application/json' },
): Request {
  return new Request('http://localhost/api/internal/driver-contact', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const newDevice = () => 'contact-test-device-' + randomBytes(6).toString('hex');

beforeAll(async () => {
  jpeg = new Uint8Array(
    await sharp({ create: { width: 320, height: 240, channels: 3, background: '#cdd' } })
      .jpeg()
      .toBuffer(),
  );
  await db.captureLink.create({ data: { token: TOKEN, label: 'Contact dock' } });
  await getBoss();
});

afterAll(async () => {
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('POST /api/internal/driver-contact', () => {
  it('saves a phone as E.164 and answers without the value', async () => {
    const deviceId = newDevice();
    const { statusToken } = await capture(deviceId);
    const res = await POST_CONTACT(
      contactRequest({ statusToken, deviceId, channel: 'PHONE', value: '+49 170 1234567' }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ saved: true, channel: 'PHONE' });
    expect(text).not.toContain(PHONE_DIGITS);
    const row = await db.driverContact.findUniqueOrThrow({ where: { deviceId } });
    expect(row.channel).toBe('PHONE');
    expect(row.value).toBe(PHONE);
  });

  it('saves an email lowercased', async () => {
    const deviceId = newDevice();
    const { statusToken } = await capture(deviceId);
    const res = await POST_CONTACT(
      contactRequest({ statusToken, deviceId, channel: 'EMAIL', value: ' Driver@Example.COM ' }),
    );
    expect(res.status).toBe(200);
    expect((await db.driverContact.findUniqueOrThrow({ where: { deviceId } })).value).toBe(EMAIL);
  });

  it('rejects invalid values with 400 VALIDATION_ERROR and stores nothing', async () => {
    const deviceId = newDevice();
    const { statusToken } = await capture(deviceId);
    for (const [channel, value] of [
      ['PHONE', '0170 1234567'],
      ['PHONE', '+49 12'],
      ['EMAIL', 'driver@example'],
      ['EMAIL', ''],
    ] as const) {
      const res = await POST_CONTACT(contactRequest({ statusToken, deviceId, channel, value }));
      expect(res.status, value).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'VALIDATION_ERROR',
      );
    }
    expect(await db.driverContact.findUnique({ where: { deviceId } })).toBeNull();
  });

  it('answers 404 for an unknown token and for a foreign device (same body, no oracle)', async () => {
    const deviceId = newDevice();
    const { statusToken } = await capture(deviceId);
    const unknown = await POST_CONTACT(
      contactRequest({ statusToken: 'no-such-token', deviceId, channel: 'EMAIL', value: EMAIL }),
    );
    const foreignId = newDevice();
    const foreign = await POST_CONTACT(
      contactRequest({ statusToken, deviceId: foreignId, channel: 'EMAIL', value: EMAIL }),
    );
    expect(unknown.status).toBe(404);
    expect(foreign.status).toBe(404);
    expect(await unknown.json()).toEqual(await foreign.json());
    expect(await db.driverContact.findUnique({ where: { deviceId: foreignId } })).toBeNull();
    expect(await db.driverContact.findUnique({ where: { deviceId } })).toBeNull();
  });

  it('replaces the row for the same device and is idempotent for identical posts', async () => {
    const deviceId = newDevice();
    const { statusToken } = await capture(deviceId);
    const post = (channel: 'PHONE' | 'EMAIL', value: string) =>
      POST_CONTACT(contactRequest({ statusToken, deviceId, channel, value }));

    expect((await post('PHONE', PHONE)).status).toBe(200);
    const first = await db.driverContact.findUniqueOrThrow({ where: { deviceId } });
    expect((await post('PHONE', PHONE)).status).toBe(200);
    expect(await db.driverContact.count({ where: { deviceId } })).toBe(1);

    await new Promise((r) => setTimeout(r, 15));
    expect((await post('EMAIL', EMAIL)).status).toBe(200);
    const second = await db.driverContact.findUniqueOrThrow({ where: { deviceId } });
    expect(await db.driverContact.count({ where: { deviceId } })).toBe(1);
    expect(second.channel).toBe('EMAIL');
    expect(second.value).toBe(EMAIL);
    expect(second.updatedAt.getTime()).toBeGreaterThan(first.updatedAt.getTime());
  });

  it.each([
    ['EMAIL', 'secret.driver@example.com', 'secret.driver@example.com'],
    ['PHONE', '+49 170 5550199', '4917055501'],
  ] as const)(
    'a forced %s write failure answers 500 and never puts the contact value in the log output (WR-05)',
    async (channel, value, needle) => {
      const deviceId = newDevice();
      const { statusToken } = await capture(deviceId);

      // Capture what the real logger actually serialises (pino writes through its stream symbol).
      const lines: string[] = [];
      const logAny = log as unknown as Record<symbol, unknown>;
      const original = logAny[pino.symbols.streamSym];
      logAny[pino.symbols.streamSym] = { write: (line: string) => void lines.push(line) };

      // A genuine Prisma validation error: the real client embeds the call arguments in its message.
      const realUpsert = prisma.driverContact.upsert.bind(prisma.driverContact);
      const spy = vi.spyOn(prisma.driverContact, 'upsert').mockImplementation(((args: {
        create: { value: string };
      }) =>
        realUpsert({
          ...args,
          create: { ...args.create, notAColumn: args.create.value },
        } as never)) as never);
      try {
        const res = await POST_CONTACT(contactRequest({ statusToken, deviceId, channel, value }));
        expect(res.status).toBe(500);
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe('INTERNAL');
      } finally {
        spy.mockRestore();
        logAny[pino.symbols.streamSym] = original;
      }

      const output = lines.join('\n');
      expect(output).toContain('unhandled route error'); // the failure itself is still logged
      expect(output).not.toContain(needle);
      expect(output).not.toContain(deviceId);
    },
  );

  it('rejects a non-JSON content type', async () => {
    const deviceId = newDevice();
    const { statusToken } = await capture(deviceId);
    const res = await POST_CONTACT(
      contactRequest(JSON.stringify({ statusToken, deviceId, channel: 'EMAIL', value: EMAIL }), {
        'content-type': 'text/plain',
      }),
    );
    expect(res.status).toBe(415);
    expect(await db.driverContact.findUnique({ where: { deviceId } })).toBeNull();
  });

  it('limits a flood from one device with 429 and Retry-After', async () => {
    const deviceId = newDevice();
    const { statusToken } = await capture(deviceId);
    let last: Response | undefined;
    for (let i = 0; i < 11; i++) {
      last = await POST_CONTACT(
        contactRequest({ statusToken, deviceId, channel: 'EMAIL', value: EMAIL }),
      );
    }
    expect(last?.status).toBe(429);
    expect(Number(last?.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

describe('retention purge', () => {
  const DAY = 86_400_000;

  it('deletes only contacts that are neither updated nor used within the period', async () => {
    const now = new Date('2027-03-01T03:17:00.000Z');
    const old = new Date(now.getTime() - 100 * DAY);
    const recent = new Date(now.getTime() - 5 * DAY);
    const tag = randomBytes(4).toString('hex');
    const mk = (suffix: string, updatedAt: Date, lastUsedAt: Date) =>
      db.driverContact.create({
        data: {
          deviceId: `purge-${tag}-${suffix}`,
          channel: 'EMAIL',
          value: `${suffix}@example.test`,
          updatedAt,
          lastUsedAt,
        },
      });
    await mk('expired', old, old);
    await mk('used', old, recent);
    await mk('fresh', recent, recent);

    const count = await purgeContacts({ now, days: 90, db });
    expect(count).toBeGreaterThanOrEqual(1);
    expect(
      await db.driverContact.findUnique({ where: { deviceId: `purge-${tag}-expired` } }),
    ).toBeNull();
    expect(
      await db.driverContact.findUnique({ where: { deviceId: `purge-${tag}-used` } }),
    ).not.toBeNull();
    expect(
      await db.driverContact.findUnique({ where: { deviceId: `purge-${tag}-fresh` } }),
    ).not.toBeNull();
  });
});

describe('privacy: the contact never reaches immutable or outward-facing data', () => {
  it('is absent from the audit log, versions, webhooks, the record and the status document', async () => {
    const deviceId = newDevice();
    const { statusToken, publicId } = await capture(deviceId);
    expect(
      (
        await POST_CONTACT(
          contactRequest({ statusToken, deviceId, channel: 'PHONE', value: PHONE }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await POST_CONTACT(
          contactRequest({ statusToken, deviceId, channel: 'EMAIL', value: EMAIL }),
        )
      ).status,
    ).toBe(200);

    const rec = await db.cmrRecord.findUniqueOrThrow({ where: { publicId } });
    const dump = JSON.stringify({
      record: rec,
      events: await db.auditEvent.findMany({ where: { cmrId: rec.id } }),
      versions: await db.cmrVersion.findMany({ where: { cmrId: rec.id } }),
      webhooks: await db.webhookDelivery.findMany({ where: { cmrId: rec.id } }),
      status: await loadCaptureStatus(statusToken, db),
    });
    for (const needle of [PHONE, PHONE_DIGITS, EMAIL, 'example.com'])
      expect(dump).not.toContain(needle);
  });

  it('a new capture from the same device refreshes lastUsedAt', async () => {
    const deviceId = newDevice();
    const { statusToken } = await capture(deviceId);
    await POST_CONTACT(contactRequest({ statusToken, deviceId, channel: 'EMAIL', value: EMAIL }));
    const long = new Date(Date.now() - 80 * 86_400_000);
    await db.driverContact.update({ where: { deviceId }, data: { lastUsedAt: long } });
    await capture(deviceId);
    const row = await db.driverContact.findUniqueOrThrow({ where: { deviceId } });
    expect(row.lastUsedAt.getTime()).toBeGreaterThan(long.getTime() + 79 * 86_400_000);
  });
});

describe('office loader (loadDriverContactForRecord)', () => {
  async function recordOf(publicId: string) {
    return db.cmrRecord.findUniqueOrThrow({ where: { publicId }, select: { id: true } });
  }

  it('returns the contact of the device that captured the record', async () => {
    const deviceId = newDevice();
    const { statusToken, publicId } = await capture(deviceId);
    await POST_CONTACT(contactRequest({ statusToken, deviceId, channel: 'PHONE', value: PHONE }));
    const rec = await recordOf(publicId);
    expect(await loadDriverContactForRecord(rec.id, db)).toEqual({
      channel: 'PHONE',
      value: PHONE,
    });

    // a change from the phone is what the office sees afterwards
    await POST_CONTACT(contactRequest({ statusToken, deviceId, channel: 'EMAIL', value: EMAIL }));
    expect(await loadDriverContactForRecord(rec.id, db)).toEqual({
      channel: 'EMAIL',
      value: EMAIL,
    });
  });

  it('is null when the device gave no contact', async () => {
    const { publicId } = await capture(newDevice());
    expect(await loadDriverContactForRecord((await recordOf(publicId)).id, db)).toBeNull();
  });

  it('is null for a record created without a device id', async () => {
    const { record } = await createCmr(
      captureInput({ actor: { kind: 'field_user', label: 'No Device', locale: 'en' } }),
      { db },
    );
    expect(await loadDriverContactForRecord(record.id, db)).toBeNull();
  });
});

describe('the contact is readable only from office code', () => {
  const ROOT = path.resolve('.');
  const ALLOWED = [
    'app/(office)/',
    'lib/office/',
    'components/office/',
    'app/api/internal/driver-contact/',
    'app/api/internal/captures/route.ts',
    'lib/jobs/handlers/contact-purge.ts',
    'scripts/demo-reset.ts',
  ];
  const SOURCE_FILE = /\.(ts|tsx)$/;
  const COMMENT_LINE = /^\s*(\/\/|\*|\/\*)/;
  const FORBIDDEN = /lib\/office\/driver-contact|driverContact\b/;

  function walk(dir: string): string[] {
    return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
      const rel = dir + '/' + e.name;
      if (e.isDirectory()) return walk(rel);
      return SOURCE_FILE.test(e.name) ? [rel] : [];
    });
  }

  it('references the loader and the table accessor only from allowed paths', () => {
    const offenders: string[] = [];
    for (const dir of ['app', 'lib', 'components', 'scripts']) {
      for (const file of walk(dir)) {
        if (ALLOWED.some((a) => file.startsWith(a))) continue;
        const code = fs
          .readFileSync(path.join(ROOT, file), 'utf8')
          .split(/\r?\n/)
          .filter((line) => !COMMENT_LINE.test(line))
          .join('\n');
        if (FORBIDDEN.test(code)) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
