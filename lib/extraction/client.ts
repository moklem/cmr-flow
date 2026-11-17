import { z } from 'zod';

// Provider-neutral extraction contract. The mock and the OpenRouter client both return an
// OpenRouter-shaped chat completion in `raw`, so one parser serves both (PITFALLS T1).

export type ExtractionPage = { bytes: Uint8Array; mime: string; fileName?: string };

export type ExtractionRequest = {
  cmrId: string;
  pages: ExtractionPage[];
  /** Mock scenario (stem of a fixture). Only honoured by the mock client. */
  scenario?: string;
  now: Date;
  signal?: AbortSignal;
};

export const chatCompletionSchema = z.object({
  id: z.string().optional(),
  model: z.string().optional(),
  provider: z.string().optional(),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullable().optional(),
        message: z
          .object({
            content: z.unknown().optional(),
            tool_calls: z
              .array(
                z.object({
                  type: z.string().optional(),
                  function: z.object({ name: z.string().optional(), arguments: z.unknown().optional() }),
                }),
              )
              .nullable()
              .optional(),
          })
          .optional(),
      }),
    )
    .optional(),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
      total_tokens: z.number().optional(),
    })
    .nullable()
    .optional(),
  // OpenRouter can answer HTTP 200 with an error object.
  error: z.unknown().optional(),
});
export type ChatCompletion = z.infer<typeof chatCompletionSchema>;

export type ExtractionUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
};

export type ExtractionResponse = {
  /** The chat-completion body exactly as received (or as the mock built it). */
  raw: unknown;
  model: string;
  usage: ExtractionUsage | null;
  latencyMs: number;
  provider: string | null;
  /** true when the answer is a recorded model answer, not a live call (D-07). */
  replay?: boolean;
};

export type ExtractionMode = 'mock' | 'live' | 'replay';

export interface ExtractionClient {
  readonly mode: ExtractionMode;
  extract(req: ExtractionRequest): Promise<ExtractionResponse>;
}

export type TransportErrorKind = 'rate_limit' | 'bad_request' | 'timeout' | 'server' | 'network';

/** Maps an HTTP status to the kind of failure; anything else counts as a network problem. */
export function kindFromStatus(status?: number): TransportErrorKind {
  if (status === 429) return 'rate_limit';
  if (status === 400) return 'bad_request';
  if (status !== undefined && status >= 500) return 'server';
  return 'network';
}

/**
 * Thrown for transport-level failures (HTTP status, timeout, missing key). pg-boss may retry.
 * `kind` tells the caller whether a retry can help: a 400 (provider rejects schema or parameter)
 * never can, a 429 only after a delay.
 */
export class ExtractionTransportError extends Error {
  readonly kind: TransportErrorKind;
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    readonly status?: number,
    opts: { kind?: TransportErrorKind; retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.name = 'ExtractionTransportError';
    this.kind = opts.kind ?? kindFromStatus(status);
    this.retryAfterSeconds = opts.retryAfterSeconds;
  }
}
