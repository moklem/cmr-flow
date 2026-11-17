import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCompletion } from '@/lib/extraction/parse';

const load = (name: string): unknown =>
  JSON.parse(readFileSync(`tests/fixtures/openrouter/${name}.json`, 'utf8')) as unknown;

describe('parseCompletion', () => {
  it('parses a valid tool call', () => {
    const r = parseCompletion(load('completion-ok'));
    expect(r.status).toBe('ok');
    expect(r.droppedKeys).toEqual([]);
    expect(r.repairs).toEqual([]);
    expect(r.wire?.dsvOrderRef?.v).toBe('DSV-RD-2026-100002');
    expect(r.wire?.goods?.[0]?.packages).toBe(24);
  });

  it('salvages valid keys and nulls a wrong-typed key (D-04)', () => {
    const r = parseCompletion(load('completion-partial'));
    expect(r.status).toBe('partial');
    expect(r.droppedKeys).toEqual(['senderName']);
    expect(r.wire?.senderName).toBeNull();
    expect(r.wire?.consigneeName?.v).toBe('Wartha Hurtownia Test Sp. z o.o.');
  });

  it('repairs a nested value that was serialized as a JSON string, once', () => {
    const r = parseCompletion(load('completion-json-in-string'));
    expect(r.status).toBe('ok');
    expect(r.repairs).toEqual(['goods']);
    expect(r.wire?.goods?.[0]?.grossWeightKg).toBe(12500);
  });

  it.each([
    ['completion-invalid-json', /not valid JSON/],
    ['completion-no-tool-call', /no tool call/],
    ['completion-length', /truncated/],
    ['completion-error-200', /error/],
  ])('asks for a retry on %s', (name, reason) => {
    const r = parseCompletion(load(name));
    expect(r.status).toBe('retry');
    expect(r.reason).toMatch(reason);
    expect(r.wire).toBeUndefined();
  });

  it('accepts arguments that arrive as an object instead of a string', () => {
    const ok = load('completion-ok') as {
      choices: { message: { tool_calls: { function: { arguments: unknown } }[] } }[];
    };
    const fn = ok.choices[0]!.message.tool_calls[0]!.function;
    fn.arguments = JSON.parse(fn.arguments as string) as unknown;
    expect(parseCompletion(ok).status).toBe('ok');
  });

  it('retries when every key is invalid', () => {
    const body = {
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            tool_calls: [{ function: { name: 'x', arguments: JSON.stringify({ senderName: 1, documentType: 'banana' }) } }],
          },
        },
      ],
    };
    expect(parseCompletion(body).status).toBe('retry');
  });

  it('ignores unknown keys (never treated as instructions or data)', () => {
    const body = {
      choices: [
        {
          finish_reason: 'stop',
          message: { tool_calls: [{ function: { arguments: JSON.stringify({ documentType: 'cmr', evil: 'x' }) } }] },
        },
      ],
    };
    const r = parseCompletion(body);
    expect(r.status).toBe('ok');
    expect(r.wire).not.toHaveProperty('evil');
  });

  describe('content-JSON salvage (free models without a tool call)', () => {
    it.each(['completion-content-json', 'completion-content-fenced'])(
      'reads the JSON from message content (%s) as partial with the content-json repair',
      (name) => {
        const r = parseCompletion(load(name));
        expect(r.status).toBe('partial');
        expect(r.repairs).toContain('content-json');
        expect(r.droppedKeys).toEqual([]);
        expect(r.wire?.dsvOrderRef?.v).toBe('DSV-RD-2026-100002');
        expect(r.wire?.goods?.[0]?.packages).toBe(24);
      },
    );

    it('applies the same per-key validation: a wrong-typed key is nulled and listed', () => {
      const body = {
        choices: [
          {
            finish_reason: 'stop',
            message: { content: 'Result: {"senderName": 7, "consigneeName": {"v": "Test GmbH", "c": 0.9}}' },
          },
        ],
      };
      const r = parseCompletion(body);
      expect(r.status).toBe('partial');
      expect(r.droppedKeys).toEqual(['senderName']);
      expect(r.wire?.senderName).toBeNull();
      expect(r.repairs).toContain('content-json');
    });

    it('still asks for a retry when the content is prose or JSON without a known key', () => {
      for (const content of ['no json here at all', '{"hello": "world"}', '{broken: json}']) {
        const r = parseCompletion({ choices: [{ finish_reason: 'stop', message: { content } }] });
        expect(r.status, content).toBe('retry');
      }
    });

    it('a tool call still wins over content and is not marked content-json', () => {
      const ok = load('completion-ok') as { choices: { message: { content: unknown } }[] };
      ok.choices[0]!.message.content = '{"documentType":"cmr"}';
      const r = parseCompletion(ok);
      expect(r.status).toBe('ok');
      expect(r.repairs).not.toContain('content-json');
    });
  });

  it('rejects a non-completion body', () => {
    expect(parseCompletion('nope').status).toBe('retry');
    expect(parseCompletion(null).status).toBe('retry');
  });
});
