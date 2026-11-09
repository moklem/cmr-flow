// Upload of one stored capture (FR-B-08). Pure helpers (classifyResponse, nextDelayMs) are
// unit-tested; uploadCapture itself needs a browser (XMLHttpRequest for real upload progress).
import type { CaptureItem, CaptureResult } from './types';

export type ResponseClass = 'sent' | 'retry' | 'rejected';

export type UploadOutcome =
  | { kind: 'sent'; result: CaptureResult }
  | { kind: 'retry'; error: 'network' | 'server' }
  | { kind: 'rejected'; code: string; status: number };

/** 200/201 sent; network error, timeout, 408, 429, 5xx retry; every other 4xx is final. */
export function classifyResponse(status: number | 'network'): ResponseClass {
  if (status === 'network') return 'retry';
  if (status === 200 || status === 201) return 'sent';
  if (status === 408 || status === 429 || status >= 500) return 'retry';
  if (status >= 400) return 'rejected';
  return 'retry';
}

const BASE_DELAYS_MS = [5_000, 15_000, 45_000, 135_000];
const MAX_DELAY_MS = 300_000;
const JITTER = 0.2;

/**
 * Delay before the next attempt. `attempt` is the number of failures so far (1 = first failure).
 * 5 s, 15 s, 45 s, 135 s, then 300 s; +-20 % jitter, never above 5 minutes (T-01-31).
 */
export function nextDelayMs(attempt: number, rand: () => number = Math.random): number {
  const base = BASE_DELAYS_MS[Math.max(0, attempt - 1)] ?? MAX_DELAY_MS;
  const jittered = base * (1 + (rand() * 2 - 1) * JITTER);
  return Math.min(MAX_DELAY_MS, Math.round(jittered));
}

/** AbortSignal.timeout exists from Chrome 103 / Safari 16; older Android Chrome needs the fallback. */
function timeoutSignal(): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(90_000);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 90_000);
  return controller.signal;
}

function readErrorCode(text: string): string {
  try {
    const parsed = JSON.parse(text) as { error?: { code?: unknown } };
    return typeof parsed.error?.code === 'string' ? parsed.error.code : 'UNKNOWN';
  } catch {
    return 'UNKNOWN';
  }
}

/**
 * Sends the stored capture with the SAME captureKey on every attempt, so a retry after a lost
 * response is answered with the first record (server side idempotency, 200 instead of 201).
 * 90 s timeout because a Render Free instance can take that long to cold start.
 */
export function uploadCapture(item: CaptureItem, onProgress?: (fraction: number) => void): Promise<UploadOutcome> {
  return new Promise((resolve) => {
    const form = new FormData();
    const m = item.meta;
    form.set('captureKey', item.captureKey);
    form.set('captureToken', m.captureToken);
    form.set('moment', m.moment);
    form.set('actorName', m.actorName);
    form.set('deviceId', m.deviceId);
    form.set('locale', m.locale);
    form.set('qualityOverrides', JSON.stringify(m.qualityOverrides));
    // The server answers 400 without it; the queue never sends an entry that lacks it (hasAttestation).
    form.set('attestation', JSON.stringify(m.attestation));
    if (m.orderHint) form.set('orderHint', m.orderHint);
    if (m.mockScenario) form.set('mockScenario', m.mockScenario);
    for (const page of item.pages) {
      form.append('pageSha256', page.sha256);
      form.append('pages', new File([page.buffer], page.name, { type: page.mime }), page.name);
    }

    const xhr = new XMLHttpRequest();
    const signal = timeoutSignal();
    const onAbort = () => xhr.abort();
    signal.addEventListener('abort', onAbort);
    let settled = false;
    const finish = (outcome: UploadOutcome) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      resolve(outcome);
    };

    xhr.open('POST', '/api/internal/captures');
    // The token also travels as a header so the server can reject a bad link before it reads the body.
    xhr.setRequestHeader('x-capture-token', m.captureToken);
    xhr.responseType = 'text';
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(e.loaded / e.total);
    };
    xhr.onerror = () => finish({ kind: 'retry', error: 'network' });
    xhr.onabort = () => finish({ kind: 'retry', error: 'network' });
    xhr.ontimeout = () => finish({ kind: 'retry', error: 'network' });
    xhr.onload = () => {
      const cls = classifyResponse(xhr.status);
      if (cls === 'sent') {
        try {
          const body = JSON.parse(xhr.responseText) as Partial<CaptureResult>;
          if (typeof body.publicId === 'string' && typeof body.viewUrl === 'string') {
            finish({
              kind: 'sent',
              result: {
                publicId: body.publicId,
                statusToken: body.statusToken ?? '',
                statusUrl: body.statusUrl ?? '',
                viewUrl: body.viewUrl,
              },
            });
            return;
          }
        } catch {
          // fall through: an unreadable acknowledgement is retried (the server replays 200)
        }
        finish({ kind: 'retry', error: 'server' });
      } else if (cls === 'retry') {
        finish({ kind: 'retry', error: xhr.status === 408 ? 'network' : 'server' });
      } else {
        finish({ kind: 'rejected', code: readErrorCode(xhr.responseText), status: xhr.status });
      }
    };
    xhr.send(form);
  });
}
