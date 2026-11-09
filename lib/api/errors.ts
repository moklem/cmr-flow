import { ZodError } from 'zod';
import { log, summarizeError } from '@/lib/log';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    /** Extra response headers, for example Retry-After on a 429. */
    public readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export type ErrorBody = { error: { code: string; message: string; details?: unknown } };

function body(code: string, message: string, details?: unknown): ErrorBody {
  return { error: details === undefined ? { code, message } : { code, message, details } };
}

/** Every error leaves the API in the same shape: { error: { code, message, details? } }. */
export function errorResponse(err: unknown): Response {
  if (err instanceof ApiError) {
    return Response.json(body(err.code, err.message, err.details), {
      status: err.status,
      headers: { 'Cache-Control': 'no-store', ...err.headers },
    });
  }
  if (err instanceof ZodError) {
    return Response.json(body('VALIDATION_ERROR', 'Request validation failed', err.issues), {
      status: 400,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  // Unknown errors never leak a stack or internals to the client, and only a redacted summary reaches
  // the log: the raw error can carry query arguments such as a driver contact (WR-05).
  log.error({ err: summarizeError(err) }, 'unhandled route error');
  return Response.json(body('INTERNAL', 'Internal error'), {
    status: 500,
    headers: { 'Cache-Control': 'no-store' },
  });
}
