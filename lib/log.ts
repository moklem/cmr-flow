import pino from 'pino';
import pretty from 'pino-pretty';

export type ErrorSummary = { name: string; code?: string; message: string; frames?: string[] };

const MAX_MESSAGE = 200;

/** Strip values that may carry personal data from one line of an error message. */
function scrub(line: string): string {
  return line
    .replace(/"[^"]*"|'[^']*'/g, '"…"')
    .replace(/\S+@\S+/g, '[email]')
    .replace(/\+?\d{5,}/g, '[number]')
    .replace(/\S{40,}/g, '[long]')
    .slice(0, MAX_MESSAGE);
}

/**
 * What may be logged about an unknown error (WR-05). Prisma and Postgres errors embed the failing
 * call with its arguments in `message` and `stack` (for example a driver contact), so neither is
 * logged as is: only the error name, its code, the FIRST non-empty message line with quoted
 * strings, e-mail addresses, long numbers and long tokens removed (for a Prisma error that line is
 * the call site, the arguments start after it), and up to five stack frames (file paths only).
 */
export function summarizeError(err: unknown): ErrorSummary {
  if (!(err instanceof Error)) return { name: 'NonError', message: typeof err };
  const code = (err as { code?: unknown }).code;
  const first = err.message.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
  const frames = (err.stack ?? '')
    .split(/\r?\n/)
    .filter((l) => /^\s+at /.test(l))
    .slice(0, 5)
    .map((l) => l.trim());
  return {
    name: err.name,
    ...(typeof code === 'string' || typeof code === 'number' ? { code: String(code) } : {}),
    message: scrub(first.trim()),
    ...(frames.length > 0 ? { frames } : {}),
  };
}

const options: pino.LoggerOptions = {
  level: process.env.LOG_LEVEL ?? 'info',
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      '*.base64',
      '*.bytes',
      '*.password',
      // Driver contact and the field credentials must never reach a log line (SPEC 24.8, WR-05).
      'value',
      '*.value',
      'contact',
      '*.contact',
      '*.contactValue',
      '*.deviceId',
      '*.statusToken',
      '*.captureToken',
    ],
    censor: '[redacted]',
  },
};

// Dev: synchronous pretty stream (no worker-thread transport, which is fragile under Turbopack).
// Production: JSON to stdout, collected by the host.
export const log =
  process.env.NODE_ENV === 'development'
    ? pino(options, pretty({ colorize: true, sync: true }))
    : pino(options);
