/**
 * One signed HTTP POST to a subscriber (FR-API-03, D-12, D-14). Never throws: network errors,
 * timeouts and SSRF refusals come back as `{status: null, error}`.
 *
 * - `t` for the signature is taken here, at send time, so every retry carries a fresh timestamp
 *   while the stored body string is sent byte for byte (Pitfall 5).
 * - The socket `lookup` is the SSRF guard (the checked address is the connected address).
 * - Redirects are never followed; a 3xx is returned as its status and counts as failed.
 * - Only the first 1 KB of the response is read. The secret and the headers never appear in the result.
 */
import http from 'node:http';
import https from 'node:https';
import { makeSafeLookup } from '@/lib/webhooks/ssrf';
import { signWebhook } from '@/lib/webhooks/sign';

export type SendRequest = {
  url: URL;
  body: string;
  secret: string;
  event: string;
  eventId: string;
  deliveryId: string;
  allowLocal: boolean;
  timeoutMs?: number;
  nowS?: number;
  lookup?: Parameters<typeof makeSafeLookup>[0]['lookup'];
};

export type SendResult = { status: number | null; durationMs: number; error: string | null; responseSnippet: string };

export const RESPONSE_CAP_BYTES = 1024;
export const DEFAULT_TIMEOUT_MS = 10_000;

function shortError(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown } | null;
  if (e && typeof e.code === 'string' && e.code !== '') return e.code.slice(0, 100);
  if (e && typeof e.message === 'string') return e.message.slice(0, 200);
  return 'REQUEST_FAILED';
}

export function sendWebhook(req: SendRequest): Promise<SendResult> {
  const started = Date.now();
  const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const payload = Buffer.from(req.body, 'utf8');
  const t = req.nowS ?? Math.floor(Date.now() / 1000);
  const transport = req.url.protocol === 'http:' ? http : https;

  return new Promise<SendResult>((resolve) => {
    let settled = false;
    const finish = (r: Omit<SendResult, 'durationMs'>) => {
      if (settled) return;
      settled = true;
      resolve({ ...r, durationMs: Date.now() - started });
    };

    let request: http.ClientRequest;
    try {
      request = transport.request(
        req.url,
        {
          method: 'POST',
          agent: false,
          lookup: makeSafeLookup({ allowLocal: req.allowLocal, lookup: req.lookup }) as never,
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': String(payload.length),
            'User-Agent': 'CMR-Flow-Webhook/1',
            'X-CMR-Signature': signWebhook(req.secret, t, req.body),
            'X-CMR-Event': req.event,
            'X-CMR-Event-Id': req.eventId,
            'X-CMR-Delivery': req.deliveryId,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          const done = () => {
            const text = Buffer.concat(chunks).toString('utf8').slice(0, RESPONSE_CAP_BYTES);
            finish({ status: res.statusCode ?? null, error: null, responseSnippet: text });
          };
          res.on('data', (chunk: Buffer) => {
            const room = RESPONSE_CAP_BYTES - size;
            if (room > 0) {
              chunks.push(chunk.subarray(0, room));
              size += Math.min(room, chunk.length);
            }
            if (size >= RESPONSE_CAP_BYTES) {
              done();
              res.destroy();
            }
          });
          res.on('end', done);
          res.on('close', done);
          res.on('error', done);
        },
      );
    } catch (err) {
      finish({ status: null, error: shortError(err), responseSnippet: '' });
      return;
    }
    request.setTimeout(timeoutMs, () => {
      finish({ status: null, error: 'TIMEOUT', responseSnippet: '' });
      request.destroy();
    });
    request.on('error', (err) => {
      const name = (err as { name?: string }).name;
      finish({ status: null, error: name === 'AbortError' || name === 'TimeoutError' ? 'TIMEOUT' : shortError(err), responseSnippet: '' });
    });
    request.end(payload);
  });
}
