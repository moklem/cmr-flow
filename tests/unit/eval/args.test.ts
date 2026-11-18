import { describe, expect, it } from 'vitest';
import { parseEvalArgs } from '../../../scripts/eval-extraction';
import { parseLatencyArgs } from '../../../scripts/report-latency';

describe('parseEvalArgs', () => {
  it('has safe defaults: no resume, no record, no gate, no paid parse retry', () => {
    expect(parseEvalArgs([])).toEqual({
      resume: false,
      record: false,
      gate: false,
      markdown: false,
      force: false,
      retryParse: false,
    });
  });

  it('reads every flag', () => {
    const a = parseEvalArgs([
      '--model', 'vendor/m:free',
      '--tool-choice', 'forced',
      '--reasoning', 'low',
      '--only', 'a, b',
      '--resume', '--record', '--gate', '--markdown', '--force', '--retry-parse',
    ]);
    expect(a).toEqual({
      model: 'vendor/m:free',
      toolChoice: 'forced',
      reasoning: 'low',
      only: ['a', 'b'],
      resume: true,
      record: true,
      gate: true,
      markdown: true,
      force: true,
      retryParse: true,
    });
  });

  it('rejects unknown flags, missing values and bad enums (no directory argument exists)', () => {
    expect(() => parseEvalArgs(['--dir', 'x'])).toThrow(/unknown argument/);
    expect(() => parseEvalArgs(['--model'])).toThrow(/needs a value/);
    expect(() => parseEvalArgs(['--model', '--gate'])).toThrow(/needs a value/);
    expect(() => parseEvalArgs(['--tool-choice', 'maybe'])).toThrow(/forced or auto/);
    expect(() => parseEvalArgs(['--reasoning', 'max'])).toThrow(/off, low, medium or high/);
  });
});

describe('parseLatencyArgs', () => {
  it('parses --since, --model and --include-replay', () => {
    const a = parseLatencyArgs(['--since', '2026-11-18', '--model', 'v/m', '--include-replay']);
    expect(a.since?.toISOString()).toBe('2026-11-18T00:00:00.000Z');
    expect(a.model).toBe('v/m');
    expect(a.includeReplay).toBe(true);
  });

  it('rejects a bad date and unknown flags', () => {
    expect(() => parseLatencyArgs(['--since', 'yesterday'])).toThrow(/ISO date/);
    expect(() => parseLatencyArgs(['--nope'])).toThrow(/unknown argument/);
  });
});
