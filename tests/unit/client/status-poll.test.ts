import { afterEach, describe, expect, it, vi } from 'vitest';
import { isDecided, isPipelineTerminal, pollStatus, stepStates, type CaptureStatus } from '@/lib/client/status-poll';

const status = (pipelineState: CaptureStatus['pipelineState'], reviewStatus = 'PROCESSING'): CaptureStatus =>
  ({ pipelineState, reviewStatus }) as CaptureStatus;
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code });

afterEach(() => vi.unstubAllGlobals());

describe('pollStatus', () => {
  it('polls until the pipeline is DONE, then stops', async () => {
    const queue = [status('RECEIVED'), status('READING'), status('DONE')];
    const fetchMock = vi.fn(async () => json(queue.shift()));
    vi.stubGlobal('fetch', fetchMock);
    const seen: string[] = [];
    await pollStatus('tok', (s) => seen.push(s.pipelineState), { intervalMs: 1 });
    expect(seen).toEqual(['RECEIVED', 'READING', 'DONE']);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('keeps polling through network errors and 5xx at the same interval', async () => {
    const steps: (() => Response)[] = [
      () => {
        throw new TypeError('network');
      },
      () => json({}, 503),
      () => json(status('FAILED')),
    ];
    const fetchMock = vi.fn(async () => steps.shift()!());
    vi.stubGlobal('fetch', fetchMock);
    const seen: string[] = [];
    await pollStatus('tok', (s) => seen.push(s.pipelineState), { intervalMs: 1 });
    expect(seen).toEqual(['FAILED']);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('stops on abort without another request', async () => {
    const fetchMock = vi.fn(async () => json(status('READING')));
    vi.stubGlobal('fetch', fetchMock);
    const ctrl = new AbortController();
    await pollStatus('tok', () => ctrl.abort(), { intervalMs: 50, signal: ctrl.signal });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('an unknown token (404) ends the loop and reports invalid', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: {} }, 404)));
    const onInvalid = vi.fn();
    await pollStatus('nope', () => undefined, { intervalMs: 1, onInvalid });
    expect(onInvalid).toHaveBeenCalledOnce();
  });

  it('a custom stop condition (status page) waits for the office decision', async () => {
    const queue = [status('DONE', 'NEEDS_REVIEW'), status('DONE', 'APPROVED')];
    vi.stubGlobal('fetch', vi.fn(async () => json(queue.shift())));
    const seen: string[] = [];
    await pollStatus('tok', (s) => seen.push(s.reviewStatus), { intervalMs: 1, stopWhen: isDecided });
    expect(seen).toEqual(['NEEDS_REVIEW', 'APPROVED']);
  });
});

describe('terminal states', () => {
  it('only DONE and FAILED end the reading', () => {
    for (const s of ['RECEIVED', 'READING', 'CHECKING'] as const) expect(isPipelineTerminal(status(s))).toBe(false);
    expect(isPipelineTerminal(status('DONE'))).toBe(true);
    expect(isPipelineTerminal(status('FAILED'))).toBe(true);
  });
});

describe('stepStates', () => {
  it('follows the pipeline state', () => {
    expect(stepStates(null)).toEqual({ received: 'done', reading: 'current', checking: 'pending' });
    expect(stepStates('READING')).toEqual({ received: 'done', reading: 'current', checking: 'pending' });
    expect(stepStates('CHECKING')).toEqual({ received: 'done', reading: 'done', checking: 'current' });
    expect(stepStates('DONE')).toEqual({ received: 'done', reading: 'done', checking: 'done' });
  });
});
