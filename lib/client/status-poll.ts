// Phone-side access to the status document of one capture (FR-B-16). Browser or node (tests).
import type { CaptureStatus } from '@/lib/cmr/capture-status';

export type { CaptureStatus };

export const POLL_INTERVAL_MS = 2000;

/** Reading is over: the next step needs the person, or nothing more will change in the pipeline. */
export function isPipelineTerminal(status: Pick<CaptureStatus, 'pipelineState'>): boolean {
  return status.pipelineState === 'DONE' || status.pipelineState === 'FAILED';
}

/** The office decided: nothing further will happen to the record. */
export function isDecided(status: Pick<CaptureStatus, 'reviewStatus'>): boolean {
  return status.reviewStatus === 'APPROVED' || status.reviewStatus === 'REJECTED';
}

export type FetchResult = { kind: 'ok'; status: CaptureStatus } | { kind: 'invalid' } | { kind: 'error' };

export async function fetchStatus(statusToken: string, signal?: AbortSignal): Promise<FetchResult> {
  try {
    const res = await fetch(`/api/internal/captures/${encodeURIComponent(statusToken)}`, {
      cache: 'no-store',
      signal,
    });
    if (res.status === 404) return { kind: 'invalid' };
    if (!res.ok) return { kind: 'error' };
    return { kind: 'ok', status: (await res.json()) as CaptureStatus };
  } catch {
    return { kind: 'error' };
  }
}

export type PollOptions = {
  intervalMs?: number;
  signal?: AbortSignal;
  /** Polling ends when this returns true. Default: the pipeline reached DONE or FAILED. */
  stopWhen?: (status: CaptureStatus) => boolean;
  onInvalid?: () => void;
};

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done);
  });
}

/**
 * Polls every `intervalMs` (2 s by default) until a terminal state or abort. A failed request
 * (no signal, 5xx) never stops the loop: it simply tries again after the same interval.
 */
export async function pollStatus(
  statusToken: string,
  onUpdate: (status: CaptureStatus) => void,
  options: PollOptions = {},
): Promise<void> {
  const { intervalMs = POLL_INTERVAL_MS, signal, stopWhen = isPipelineTerminal, onInvalid } = options;
  while (!signal?.aborted) {
    const result = await fetchStatus(statusToken, signal);
    if (signal?.aborted) return;
    if (result.kind === 'invalid') {
      onInvalid?.();
      return;
    }
    if (result.kind === 'ok') {
      onUpdate(result.status);
      if (stopWhen(result.status)) return;
    }
    await sleep(intervalMs, signal);
  }
}

export type ProcessingStepKey = 'received' | 'reading' | 'checking';
export type StepState = 'done' | 'current' | 'pending';

/** Which processing step is done, current or waiting, from the server's pipeline state. */
export function stepStates(state: CaptureStatus['pipelineState'] | null): Record<ProcessingStepKey, StepState> {
  if (state === 'DONE') return { received: 'done', reading: 'done', checking: 'done' };
  if (state === 'CHECKING') return { received: 'done', reading: 'done', checking: 'current' };
  // READING, RECEIVED, or nothing polled yet: the upload itself is acknowledged.
  return { received: 'done', reading: 'current', checking: 'pending' };
}
