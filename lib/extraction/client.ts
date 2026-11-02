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
};

export interface ExtractionClient {
  readonly mode: 'mock' | 'live';
  extract(req: ExtractionRequest): Promise<ExtractionResponse>;
}

/** Thrown for transport-level failures (HTTP status, timeout, missing key). pg-boss may retry. */
export class ExtractionTransportError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ExtractionTransportError';
  }
}
