import { describe, expect, it, vi } from 'vitest';
import { keyValues } from '@/lib/cmr/fields';
import { toCmrFields } from '@/lib/cmr/wire';
import { parseCompletion } from '@/lib/extraction/parse';
import { PITCH_ORDER_ID, pitchOrders } from '@/prisma/seed-data/pitch-orders';

// MOCK_FORCE_SCENARIO (quick task 261202-pit): env is parsed once at import, so each test loads the
// mock client fresh after setting the variable.

const now = new Date('2026-12-03T10:00:00Z');
const page = (fileName?: string) => ({ bytes: new Uint8Array([1]), mime: 'image/jpeg', fileName });

async function load(force: string | undefined) {
  vi.resetModules();
  process.env.DATABASE_URL ??= 'postgresql://cmr:cmr@localhost:5433/cmr';
  process.env.MOCK_LATENCY_MS = '0';
  if (force === undefined) delete process.env.MOCK_FORCE_SCENARIO;
  else process.env.MOCK_FORCE_SCENARIO = force;
  const { MockExtractionClient } = await import('@/lib/extraction/mock');
  return new MockExtractionClient();
}

describe('MOCK_FORCE_SCENARIO', { timeout: 30_000 }, () => {
  it('answers every upload with the pitch CMR, whatever scenario or file name the client sent', async () => {
    const client = await load('pitch-air-distillations');
    for (const req of [
      { scenario: undefined, fileName: undefined },
      { scenario: 'pod-reservations-100008', fileName: 'camera-photo.jpg' },
      { scenario: undefined, fileName: 'pod-clean-100002.jpg' },
    ]) {
      const res = await client.extract({ cmrId: 'c', pages: [page(req.fileName)], scenario: req.scenario, now });
      const parsed = parseCompletion(res.raw);
      expect(parsed.status).toBe('ok');
      const kv = keyValues(toCmrFields(parsed.wire!));
      expect(kv.dsvOrderRef.value).toBe(PITCH_ORDER_ID);
      expect(kv.box24Signature.value).toBe(true);
      expect(kv.deliveryCity.value).toBe('Sarajevo');
    }
  });

  it('the pitch fixture agrees with the seeded pitch order (so the document match is exact)', async () => {
    const order = pitchOrders(now)[0]!;
    const client = await load('pitch-air-distillations');
    const res = await client.extract({ cmrId: 'c', pages: [page()], now });
    const data = toCmrFields(parseCompletion(res.raw).wire!);
    const kv = keyValues(data);
    expect(kv.consigneeName.value).toBe(order.consignee.name);
    expect(kv.deliveryCity.value).toBe(order.deliveryPlace.city);
    expect(kv.packagesTotal.value).toBe(order.goods[0]!.packages);
    expect(kv.weightTotalKg.value).toBe(order.goods[0]!.grossWeightKg);
    expect(data.otherIndications.tractorPlate.value).toBe(order.tractorPlate);
    expect(data.otherIndications.trailerPlate.value).toBe(order.trailerPlate);
  });

  it('a forced scenario without a fixture fails loudly instead of falling back to generic', async () => {
    const client = await load('no-such-scenario');
    await expect(client.extract({ cmrId: 'c', pages: [page()], now })).rejects.toThrow(/no-such-scenario/);
  });

  it('without the variable the scenario still comes from the client (pitch fixture is not reachable)', async () => {
    const client = await load(undefined);
    const res = await client.extract({ cmrId: 'c', pages: [page()], scenario: 'pitch-air-distillations', now });
    expect(res.model).toBe('mock/generic');
  });
});
