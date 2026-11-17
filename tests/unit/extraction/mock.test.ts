import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { keyValues } from '@/lib/cmr/fields';
import { toCmrFields } from '@/lib/cmr/wire';
import { acceptMockScenario, scenarioFor } from '@/lib/extraction';
import { MockExtractionClient, resolveScenario, stemOf } from '@/lib/extraction/mock';
import { parseCompletion } from '@/lib/extraction/parse';

process.env.DATABASE_URL ??= 'postgresql://cmr:cmr@localhost:5433/cmr';
process.env.MOCK_LATENCY_MS = '0';

const now = new Date('2026-11-02T10:00:00Z');
const page = (fileName?: string) => ({ bytes: new Uint8Array([1]), mime: 'image/jpeg', fileName });
const client = new MockExtractionClient();

async function run(scenario?: string, fileName?: string) {
  const res = await client.extract({ cmrId: 'c1', pages: [page(fileName)], scenario, now });
  return { res, parsed: parseCompletion(res.raw) };
}

describe('MockExtractionClient', () => {
  it('returns an OpenRouter-shaped completion that the live parser accepts', async () => {
    const { res, parsed } = await run('pod-clean-100002');
    expect(res.model).toBe('mock/pod-clean-100002');
    expect(res.provider).toBe('mock');
    const choice = (res.raw as { choices: { message: { tool_calls: { function: { arguments: string } }[] } }[] })
      .choices[0]!;
    expect(typeof choice.message.tool_calls[0]!.function.arguments).toBe('string');
    expect(parsed.status).toBe('ok');
    const fields = toCmrFields(parsed.wire!);
    expect(keyValues(fields).dsvOrderRef.value).toBe('DSV-RD-2026-100002');
    expect(keyValues(fields).box24Signature.value).toBe(true);
  });

  it('resolves date tokens against now', async () => {
    const { parsed } = await run('pod-clean-100002');
    expect(keyValues(toCmrFields(parsed.wire!)).box24Date.value).toBe('2026-11-01');
  });

  it('resolution order: explicit scenario, then file name stem, then generic', async () => {
    expect(await resolveScenario({ scenario: 'pod-unsigned-100004', pages: [page('pod-clean-100002.jpg')] })).toBe(
      'pod-unsigned-100004',
    );
    expect(await resolveScenario({ pages: [page('POD-Clean-100002.JPG')] })).toBe('pod-clean-100002');
    expect(await resolveScenario({ pages: [page('IMG_2041.jpg')] })).toBe('generic');
    expect(await resolveScenario({ scenario: 'does-not-exist', pages: [page()] })).toBe('generic');
  });

  it('never lets a client-supplied scenario escape the fixture directory', async () => {
    expect(await resolveScenario({ scenario: '../../.env', pages: [page()] })).toBe('generic');
    expect(await resolveScenario({ scenario: '..\\..\\package', pages: [page()] })).toBe('generic');
    expect(stemOf('..\\..\\x.jpg')).toBe('x');
  });

  it('generic is a needs-review sample: amber confidences and no order ref', async () => {
    const { parsed } = await run(undefined, 'IMG_1.jpg');
    const kv = keyValues(toCmrFields(parsed.wire!));
    expect(kv.dsvOrderRef.value).toBeNull();
    expect(kv.consigneeName.confidence).toBeLessThan(0.85);
    expect(kv.box24Signature.value).toBe(true);
    expect(kv.box24Signature.confidence).toBeLessThan(0.85);
  });

  it('not-a-cmr yields documentType other', async () => {
    const { parsed } = await run('not-a-cmr');
    expect(parsed.wire?.documentType).toBe('other');
  });

  it.each([
    ['bad-json', 'retry'],
    ['no-tool-call', 'retry'],
    ['length', 'retry'],
    ['partial', 'partial'],
  ])('<stem>.mock.json scenario %s returns the raw body verbatim (%s)', async (stem, status) => {
    const { parsed } = await run(stem);
    expect(parsed.status).toBe(status);
  });

  it('partial: salvages valid keys and drops the two wrong-typed ones', async () => {
    const { parsed } = await run('partial');
    expect(parsed.droppedKeys.sort()).toEqual(['senderName', 'tractorPlate']);
    expect(parsed.wire?.dsvOrderRef?.v).toBe('DSV-RD-2026-100002');
  });

  it('every image fixture parses to a stored wire the mapper accepts', async () => {
    const stems = readdirSync('fixtures/cmr-images')
      .filter((f) => f.endsWith('.expected.json'))
      .map((f) => f.replace('.expected.json', ''));
    expect(stems.length).toBeGreaterThanOrEqual(10);
    for (const stem of stems) {
      const { parsed } = await run(stem);
      expect(parsed.status, stem).toBe('ok');
      expect(toCmrFields(parsed.wire!).meta.documentType.value, stem).toBeTruthy();
    }
  });
});

describe('scenario is a mock-only hook (D-05, T-01-32, T-01-37)', () => {
  const record = { meta: { mockScenario: 'pod-clean-100002' } };
  it('scenarioFor honours the stored scenario only in mock mode', () => {
    expect(scenarioFor(record, 'mock')).toBe('pod-clean-100002');
    expect(scenarioFor(record, 'live')).toBeUndefined();
    expect(scenarioFor({ meta: {} }, 'mock')).toBeUndefined();
  });
  it('acceptMockScenario drops a client-supplied scenario in live mode', () => {
    expect(acceptMockScenario('x', 'mock')).toBe('x');
    expect(acceptMockScenario('x', 'live')).toBeUndefined();
    expect(acceptMockScenario(undefined, 'mock')).toBeUndefined();
  });
});

describe('replay mode never honours a scenario (T-03-29)', () => {
  it('scenarioFor and acceptMockScenario return undefined for replay', () => {
    expect(scenarioFor({ meta: { mockScenario: 'pod-clean-100002' } }, 'replay')).toBeUndefined();
    expect(acceptMockScenario('x', 'replay')).toBeUndefined();
  });
});
