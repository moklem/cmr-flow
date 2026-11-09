import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '@/lib/audit/canonical';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';
import { MAX_REQUEST_BYTES } from '@/lib/uploads/validate';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { POST } from '@/app/api/internal/captures/route';
import { GET as GET_LINK } from '@/app/api/internal/capture-links/[token]/route';
import { GET as GET_FILE } from '@/app/api/internal/files/[token]/[fileId]/route';

const url = process.env.TEST_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_test';
// The route handlers use the lazy singletons, which read DATABASE_URL.
process.env.DATABASE_URL = url;
const db = createPrismaClient(url, 5);

const TOKEN = 'route-test-capture-token-' + randomBytes(8).toString('hex');
const EXPIRED = 'route-test-expired-token-' + randomBytes(8).toString('hex');

let jpeg: Uint8Array;

type Page = { bytes: Uint8Array; name?: string; sha256?: string };

async function formRequest(
  pages: Page[],
  fields: Record<string, string | undefined> = {},
): Promise<Request> {
  const fd = new FormData();
  const base: Record<string, string | undefined> = {
    captureKey: randomUUID(),
    captureToken: TOKEN,
    moment: 'delivery_pod',
    actorName: 'Test Driver',
    deviceId: 'device-test-1',
    locale: 'en',
    qualityOverrides: '[]',
    attestation: JSON.stringify({
      qualityOk: true,
      signed: true,
      moment: 'delivery_pod',
      at: '2026-11-04T10:00:00.000Z',
    }),
    ...fields,
  };
  for (const [k, v] of Object.entries(base)) if (v !== undefined) fd.append(k, v);
  for (const p of pages) {
    fd.append('pageSha256', p.sha256 ?? sha256Hex(p.bytes));
    fd.append('pages', new File([p.bytes as Uint8Array<ArrayBuffer>], p.name ?? 'page.jpg', { type: 'image/jpeg' }));
  }
  // A Request built from FormData carries no Content-Length: serialize first, then set it.
  const r = new Response(fd);
  const buf = await r.arrayBuffer();
  return new Request('http://localhost/api/internal/captures', {
    method: 'POST',
    body: buf,
    headers: {
      'content-type': r.headers.get('content-type') ?? '',
      'content-length': String(buf.byteLength),
      // The credential is checked from the header before the body is read (WR-01).
      ...(base.captureToken === undefined ? {} : { 'x-capture-token': base.captureToken }),
    },
  });
}

async function expectError(res: Response, status: number | number[], code: string) {
  const allowed = Array.isArray(status) ? status : [status];
  expect(allowed).toContain(res.status);
  const body = (await res.json()) as { error: { code: string; message: string } };
  expect(body.error.code).toBe(code);
  expect(typeof body.error.message).toBe('string');
  expect(Object.keys(body)).toEqual(['error']);
}

beforeAll(async () => {
  jpeg = new Uint8Array(
    await sharp({ create: { width: 320, height: 240, channels: 3, background: '#ccd' } })
      .jpeg()
      .toBuffer(),
  );
  await db.captureLink.createMany({
    data: [
      { token: TOKEN, label: 'Dock 7', orderHint: 'DSV-RD-2026-000123' },
      { token: EXPIRED, label: 'Old dock', expiresAt: new Date(Date.now() - 1000) },
    ],
  });
  await getBoss();
});

afterAll(async () => {
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('POST /api/internal/captures', () => {
  it('creates a record: 201 with receipt, status and view URLs', async () => {
    const res = await POST(await formRequest([{ bytes: jpeg }]));
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as {
      publicId: string;
      statusToken: string;
      statusUrl: string;
      viewUrl: string;
    };
    expect(body.publicId).toMatch(/^CMR-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(body.statusUrl).toBe('/status/' + body.statusToken);
    expect(body.viewUrl).toMatch(/^\/v\/[A-Za-z0-9_-]{43}$/);
    const rec = await db.cmrRecord.findUniqueOrThrow({ where: { publicId: body.publicId } });
    const file = await db.fileRef.findFirstOrThrow({ where: { cmrId: rec.id } });
    expect(file.mime).toBe('image/jpeg');
    expect(file.sha256).toBe(sha256Hex(jpeg));
    expect(rec.captureLinkToken).toBe(TOKEN);
  });

  it('replays the same captureKey with 200 and the same publicId', async () => {
    const captureKey = randomUUID();
    const first = await POST(await formRequest([{ bytes: jpeg }], { captureKey }));
    const second = await POST(await formRequest([{ bytes: jpeg }], { captureKey }));
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    const a = (await first.json()) as { publicId: string; viewUrl: string };
    const b = (await second.json()) as { publicId: string; viewUrl: string };
    expect(b.publicId).toBe(a.publicId);
    expect(b.viewUrl).toBe(a.viewUrl);
  });

  it('stores a mock scenario from the form field or the header in mock mode (D-05)', async () => {
    const a = await POST(await formRequest([{ bytes: jpeg }], { mockScenario: 'pod-clean-100002' }));
    const pubA = ((await a.json()) as { publicId: string }).publicId;
    const recA = await db.cmrRecord.findUniqueOrThrow({ where: { publicId: pubA } });
    expect((recA.meta as { mockScenario?: string }).mockScenario).toBe('pod-clean-100002');
  });

  describe('driver attestation (SPEC 24.5)', () => {
    const claim = (over: Record<string, unknown> = {}) =>
      JSON.stringify({ qualityOk: true, signed: true, moment: 'delivery_pod', at: '2026-11-04T10:00:00.000Z', ...over });

    async function expectNothingCreated(captureKey: string) {
      expect(await db.cmrRecord.findUnique({ where: { captureKey } })).toBeNull();
    }

    it.each([
      ['missing', undefined],
      ['qualityOk false', claim({ qualityOk: false })],
      ['signed false', claim({ signed: false })],
      ['malformed JSON', '{not json'],
      ['moment different from the form moment', claim({ moment: 'pickup' })],
      ['unknown extra key', claim({ extra: 1 })],
      ['non-ISO time', claim({ at: 'yesterday' })],
    ])('rejects an attestation that is %s with VALIDATION_ERROR and creates nothing', async (_name, attestation) => {
      const captureKey = randomUUID();
      const res = await POST(await formRequest([{ bytes: jpeg }], { captureKey, attestation }));
      await expectError(res, 400, 'VALIDATION_ERROR');
      await expectNothingCreated(captureKey);
    });

    it('stores the attestation with the name in meta and without the name in the captured event, and the chain verifies', async () => {
      const res = await POST(await formRequest([{ bytes: jpeg }]));
      expect(res.status).toBe(201);
      const { publicId } = (await res.json()) as { publicId: string };
      const rec = await db.cmrRecord.findUniqueOrThrow({ where: { publicId } });
      const expected = {
        qualityOk: true,
        signed: true,
        moment: 'DELIVERY_POD',
        at: '2026-11-04T10:00:00.000Z',
      };
      expect((rec.meta as { attestation?: unknown }).attestation).toEqual({ ...expected, actorName: 'Test Driver' });
      const captured = await db.auditEvent.findFirstOrThrow({ where: { cmrId: rec.id, type: 'captured' } });
      expect((captured.payload as { attestation?: unknown }).attestation).toEqual(expected);
      // Neither the typed name nor a client file name is in the hashed event (WR-04).
      expect(JSON.stringify(captured.payload)).not.toContain('Test Driver');
      expect(JSON.stringify(captured.payload)).not.toContain('page.jpg');
      expect((await verifyRecord(rec.id, db)).valid).toBe(true);
    });
  });

  it('rejects 5 pages with TOO_MANY_PAGES', async () => {
    const res = await POST(await formRequest(Array.from({ length: 5 }, () => ({ bytes: jpeg }))));
    await expectError(res, [413, 422], 'TOO_MANY_PAGES');
  });

  it('rejects a page over 10 MB with PAGE_TOO_LARGE', async () => {
    const big = new Uint8Array(10 * 1024 * 1024 + 1);
    big.set([0xff, 0xd8, 0xff]);
    const res = await POST(await formRequest([{ bytes: big }]));
    await expectError(res, 413, 'PAGE_TOO_LARGE');
  });

  it('rejects a text file renamed .jpg with UNSUPPORTED_MEDIA', async () => {
    const text = new TextEncoder().encode('this is not an image, just text pretending');
    const res = await POST(await formRequest([{ bytes: text, name: 'fake.jpg' }]));
    await expectError(res, 415, 'UNSUPPORTED_MEDIA');
  });

  it('rejects a pageSha256 that does not match the bytes with HASH_MISMATCH', async () => {
    const res = await POST(await formRequest([{ bytes: jpeg, sha256: 'a'.repeat(64) }]));
    await expectError(res, 422, 'HASH_MISMATCH');
  });

  it('rejects unknown and expired capture tokens with CAPTURE_LINK_INVALID', async () => {
    await expectError(
      await POST(await formRequest([{ bytes: jpeg }], { captureToken: 'does-not-exist' })),
      404,
      'CAPTURE_LINK_INVALID',
    );
    await expectError(
      await POST(await formRequest([{ bytes: jpeg }], { captureToken: EXPIRED })),
      404,
      'CAPTURE_LINK_INVALID',
    );
  });

  it('rejects a missing captureKey with VALIDATION_ERROR', async () => {
    const res = await POST(await formRequest([{ bytes: jpeg }], { captureKey: undefined }));
    await expectError(res, 400, 'VALIDATION_ERROR');
  });

  it('rejects a request without Content-Length with 411 and never parses the body', async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024));
        if (pulled >= 3) controller.close();
      },
    });
    const req = new Request('http://localhost/api/internal/captures', {
      method: 'POST',
      body: stream,
      // @ts-expect-error duplex is required for streaming bodies in Node
      duplex: 'half',
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
    });
    expect(req.headers.get('content-length')).toBeNull();
    await expectError(await POST(req), 411, 'LENGTH_REQUIRED');
    expect(pulled).toBeLessThanOrEqual(1);
  });

  it('stops reading a streamed body that exceeds the cap despite a small Content-Length', async () => {
    let sent = 0;
    const chunk = new Uint8Array(1024 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent > 80) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(chunk);
      },
    });
    const req = new Request('http://localhost/api/internal/captures', {
      method: 'POST',
      body: stream,
      // @ts-expect-error duplex is required for streaming bodies in Node
      duplex: 'half',
      headers: { 'content-type': 'multipart/form-data; boundary=x', 'content-length': '100', 'x-capture-token': TOKEN },
    });
    await expectError(await POST(req), 413, 'PAYLOAD_TOO_LARGE');
    expect(sent * chunk.byteLength).toBeLessThan(MAX_REQUEST_BYTES + 8 * chunk.byteLength);
  });

  describe('cheap checks run before the body is read (WR-01)', () => {
    /** A request whose body stream records whether anyone pulled from it. */
    function streamed(headers: Record<string, string>) {
      const state = { pulled: 0 };
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          state.pulled += 1;
          controller.enqueue(new Uint8Array(1024));
          if (state.pulled >= 3) controller.close();
        },
      });
      const req = new Request('http://localhost/api/internal/captures', {
        method: 'POST',
        body: stream,
        // @ts-expect-error duplex is required for streaming bodies in Node
        duplex: 'half',
        headers: { 'content-type': 'multipart/form-data; boundary=x', 'content-length': '1000', ...headers },
      });
      return { req, state };
    }

    it('answers an unknown capture token with 404 without reading the body', async () => {
      const { req, state } = streamed({ 'x-capture-token': 'does-not-exist' });
      await expectError(await POST(req), 404, 'CAPTURE_LINK_INVALID');
      // The stream primes one chunk on construction (as in the 411 test); nothing reads past it.
      expect(state.pulled).toBeLessThanOrEqual(1);
    });

    it('answers an expired capture token with 404 without reading the body', async () => {
      const { req, state } = streamed({ 'x-capture-token': EXPIRED });
      await expectError(await POST(req), 404, 'CAPTURE_LINK_INVALID');
      // The stream primes one chunk on construction (as in the 411 test); nothing reads past it.
      expect(state.pulled).toBeLessThanOrEqual(1);
    });

    it('answers a missing token header with 400 without reading the body', async () => {
      const { req, state } = streamed({});
      await expectError(await POST(req), 400, 'VALIDATION_ERROR');
      // The stream primes one chunk on construction (as in the 411 test); nothing reads past it.
      expect(state.pulled).toBeLessThanOrEqual(1);
    });

    it('rejects a form captureToken that differs from the header and creates nothing', async () => {
      const captureKey = randomUUID();
      const base = await formRequest([{ bytes: jpeg }], { captureKey });
      const fd = await base.clone().arrayBuffer();
      const other = 'route-test-other-token-' + randomBytes(4).toString('hex');
      await db.captureLink.create({ data: { token: other, label: 'Other dock' } });
      const req2 = new Request(base.url, {
        method: 'POST',
        body: fd,
        headers: { ...Object.fromEntries(base.headers), 'x-capture-token': other },
      });
      await expectError(await POST(req2), 400, 'VALIDATION_ERROR');
      expect(await db.cmrRecord.findUnique({ where: { captureKey } })).toBeNull();
    });

    it('limits one client address with 429 and Retry-After, and a spoofed leading x-forwarded-for does not help', async () => {
      const real = '192.0.2.' + (Math.floor(Math.random() * 200) + 1);
      const attempt = (i: number) =>
        POST(
          new Request('http://localhost/api/internal/captures', {
            method: 'POST',
            body: new Uint8Array(16),
            headers: {
              'content-type': 'multipart/form-data; boundary=x',
              'content-length': '16',
              'x-capture-token': 'does-not-exist',
              'x-forwarded-for': '10.1.1.' + i + ', ' + real,
            },
          }),
        );
      for (let i = 0; i < 30; i++) await expectError(await attempt(i), 404, 'CAPTURE_LINK_INVALID');
      const blocked = await attempt(99);
      await expectError(blocked, 429, 'RATE_LIMITED');
      expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    });
  });

  it('rejects a Content-Length over the cap before reading the body', async () => {
    const req = new Request('http://localhost/api/internal/captures', {
      method: 'POST',
      body: new Uint8Array(16),
      headers: {
        'content-type': 'multipart/form-data; boundary=x',
        'content-length': String(MAX_REQUEST_BYTES + 1),
      },
    });
    await expectError(await POST(req), 413, 'PAYLOAD_TOO_LARGE');
  });
});

describe('GET /api/internal/capture-links/[token]', () => {
  const call = (token: string) =>
    GET_LINK(new Request('http://localhost/x'), { params: Promise.resolve({ token }) });

  it('returns label and orderHint for a valid link', async () => {
    const res = await call(TOKEN);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ label: 'Dock 7', orderHint: 'DSV-RD-2026-000123' });
  });

  it('returns 404 CAPTURE_LINK_INVALID otherwise', async () => {
    await expectError(await call('nope'), 404, 'CAPTURE_LINK_INVALID');
    await expectError(await call(EXPIRED), 404, 'CAPTURE_LINK_INVALID');
  });
});

describe('GET /api/internal/files/[token]/[fileId]', () => {
  it('streams the original bytes for a valid VIEW token and 404s otherwise', async () => {
    const res = await POST(await formRequest([{ bytes: jpeg }]));
    const { publicId, viewUrl } = (await res.json()) as { publicId: string; viewUrl: string };
    const viewToken = viewUrl.split('/').pop() as string;
    const rec = await db.cmrRecord.findUniqueOrThrow({ where: { publicId } });
    const file = await db.fileRef.findFirstOrThrow({ where: { cmrId: rec.id } });
    const call = (token: string, fileId: string) =>
      GET_FILE(new Request('http://localhost/x'), { params: Promise.resolve({ token, fileId }) });

    const ok = await call(viewToken, file.id);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/jpeg');
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
    expect(ok.headers.get('cache-control')).toBe('private, max-age=300');
    expect(Buffer.compare(Buffer.from(await ok.arrayBuffer()), Buffer.from(jpeg))).toBe(0);

    await expectError(await call('bad-token', file.id), 404, 'NOT_FOUND');
    await expectError(await call(viewToken, 'bad-file'), 404, 'NOT_FOUND');
    await db.shareLink.update({ where: { token: viewToken }, data: { revokedAt: new Date() } });
    await expectError(await call(viewToken, file.id), 404, 'NOT_FOUND');
  });
});
