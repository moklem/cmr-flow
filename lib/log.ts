import pino from 'pino';
import pretty from 'pino-pretty';

const options: pino.LoggerOptions = {
  level: process.env.LOG_LEVEL ?? 'info',
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      '*.base64',
      '*.bytes',
      '*.password',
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
