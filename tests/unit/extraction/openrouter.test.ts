import { describe, expect, it } from 'vitest';
import { TOOL_NAME } from '@/lib/extraction/prompt';
import { buildRequestBody, resolveDataCollection } from '@/lib/extraction/openrouter';

const pages = [{ bytes: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), mime: 'image/jpeg' }];
const base = {
  model: 'vendor/vision-forced',
  dataCollection: 'deny' as const,
  orderRefPattern: 'DSV-RD-\\d{4}-\\d{6}',
};

describe('resolveDataCollection', () => {
  it('defaults to allow for free-tier slugs and deny otherwise', () => {
    expect(resolveDataCollection('vendor/model:free', undefined)).toBe('allow');
    expect(resolveDataCollection('vendor/model', undefined)).toBe('deny');
  });
  it('an explicit setting always wins', () => {
    expect(resolveDataCollection('vendor/model:free', 'deny')).toBe('deny');
    expect(resolveDataCollection('vendor/model', 'allow')).toBe('allow');
  });
});

describe('buildRequestBody', () => {
  it('sends a forced function tool_choice in forced mode', () => {
    const body = buildRequestBody({ pages }, { ...base, toolChoice: 'forced' });
    expect(body.tool_choice).toEqual({ type: 'function', function: { name: TOOL_NAME } });
    expect(body.model).toBe('vendor/vision-forced');
    expect(body.tools[0]?.function.name).toBe(TOOL_NAME);
    expect(body.temperature).toBe(0);
  });

  it('sends auto plus an explicit instruction in auto mode', () => {
    const body = buildRequestBody({ pages }, { ...base, toolChoice: 'auto' });
    expect(body.tool_choice).toBe('auto');
    const parts = body.messages[1]?.content as { type: string; text?: string }[];
    const text = parts.find((p) => p.type === 'text')?.text ?? '';
    expect(text).toContain(`You must call the tool ${TOOL_NAME} exactly once`);
  });

  it('puts images before the text and takes data_collection from the config', () => {
    const body = buildRequestBody({ pages }, { ...base, toolChoice: 'auto', dataCollection: 'allow' });
    const parts = body.messages[1]?.content as { type: string }[];
    expect(parts.map((p) => p.type)).toEqual(['image_url', 'text']);
    expect(body.provider.data_collection).toBe('allow');
    expect(body.provider.require_parameters).toBe(true);
  });

  it('uses a non-strict tool schema (D-02)', () => {
    const body = buildRequestBody({ pages }, { ...base, toolChoice: 'auto' });
    expect(JSON.stringify(body.tools)).not.toContain('"strict":true');
  });
});
