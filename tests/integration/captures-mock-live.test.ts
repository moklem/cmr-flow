import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '@/lib/audit/canonical';
import { createPrismaClient } from '@/lib/db';
import { getBoss } from '@/lib/jobs/boss';

// T-01-32 / T-01-37: a client-supplied mock scenario must neither be stored nor used in live mode.
// The env is read lazily once per module graph, so this file runs the whole route in live mode.
const url = process.env.TEST_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_test';
process.env.DATABASE_URL = url;
process.env.EXTRACTION_MODE = 'live';
process.env.EXTRACTION_MODEL = 'vendor/test-model';
process.env.OPENROUTER_API_KEY = 'test-key-not-used';
process.env.RUN_WORKERS = 'false';
const db = createPrismaClient(url, 5);
const TOKEN = 'live-mode-capture-token-' + randomBytes(8).toString('hex');

let jpeg: Uint8Array;
let POST: (r: Request) => Promise<Response>;

async function upload(fields: Record<string, string>, headers: Record<string, string> = {}) {
  const fd = new FormData();
  const base: Record<string, string> = {
    captureKey: randomUUID(),
    captureToken: TOKEN,
    moment: 'delivery_pod',
    actorName: 'Test Driver',
    deviceId: 'device-live-1',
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
  for (const [k, v] of Object.entries(base)) fd.append(k, v);
  fd.append('pageSha256', sha256Hex(jpeg));
  fd.append('pages', new File([jpeg as Uint8Array<ArrayBuffer>], 'pod-clean-100002.jpg', { type: 'image/jpeg' }));
  const r = new Response(fd);
  const buf = await r.arrayBuffer();
  return POST(
    new Request('http://localhost/api/internal/captures', {
      method: 'POST',
      body: buf,
      headers: {
        'content-type': r.headers.get('content-type') ?? '',
        'content-length': String(buf.byteLength),
        'x-capture-token': TOKEN,
        ...headers,
      },
    }),
  );
}

beforeAll(async () => {
  ({ POST } = await import('@/app/api/internal/captures/route'));
  jpeg = new Uint8Array(
    await sharp({ create: { width: 200, height: 150, channels: 3, background: '#cdd' } }).jpeg().toBuffer(),
  );
  await db.captureLink.create({ data: { token: TOKEN, label: 'Live dock' } });
  await getBoss();
});

afterAll(async () => {
  await (await getBoss()).stop({ graceful: false });
  await db.$disconnect();
});

describe('mock scenario in live mode', () => {
  it('drops a mockScenario form field instead of storing it', async () => {
    const res = await upload({ mockScenario: 'pod-clean-100002' });
    expect(res.status).toBe(201);
    const { publicId } = (await res.json()) as { publicId: string };
    const rec = await db.cmrRecord.findUniqueOrThrow({ where: { publicId } });
    const meta = rec.meta as { mockScenario?: string; fileNames: string[] };
    expect(meta.mockScenario).toBeUndefined();
    expect(meta.fileNames).toEqual(['pod-clean-100002.jpg']); // the file name is still data, not a scenario
  });

  it('drops the x-mock-scenario header as well', async () => {
    const res = await upload({}, { 'x-mock-scenario': 'bad-json' });
    expect(res.status).toBe(201);
    const { publicId } = (await res.json()) as { publicId: string };
    const rec = await db.cmrRecord.findUniqueOrThrow({ where: { publicId } });
    expect((rec.meta as { mockScenario?: string }).mockScenario).toBeUndefined();
  });
});
