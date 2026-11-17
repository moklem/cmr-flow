import { sha256Hex } from '@/lib/audit/canonical';
import { env } from '@/lib/env';
import { log } from '@/lib/log';
import {
  ExtractionTransportError,
  type ExtractionClient,
  type ExtractionRequest,
  type ExtractionResponse,
  type ExtractionUsage,
} from '@/lib/extraction/client';
import { stemOf } from '@/lib/extraction/mock';
import {
  RECORDINGS_ROOT,
  dhashOfBytes,
  loadRecordingRaw,
  readIndex,
  recordingDirName,
  resolveRecording,
} from '@/lib/extraction/recordings';

// Replay mode (D-07, D-17): answers with the model's recorded raw chat-completion body, so the normal
// parser and pipeline run on real model output when a live call is not possible. It never invents a
// value: an image without a recording is a visible failure, not a guess (CLAUDE.md principle 3).

export type ReplayClientOptions = {
  /** Recordings root (tests use a temp directory or tests/fixtures/recordings). */
  root?: string;
  /** Recording set directory name. Default: EXTRACTION_REPLAY_SET, else the sanitised EXTRACTION_MODEL, else 'default'. */
  set?: string;
  /** Explicit index key. Set by server-side seeding code only, never from a request. */
  forcedScenario?: string;
  /** Upper bound of the simulated model latency in ms. Default: REPLAY_LATENCY_MS. */
  latencyMs?: number;
};

function defaultSet(): string {
  if (env.EXTRACTION_REPLAY_SET) return env.EXTRACTION_REPLAY_SET;
  if (env.EXTRACTION_MODEL) {
    try {
      return recordingDirName(env.EXTRACTION_MODEL);
    } catch {
      return 'default';
    }
  }
  return 'default';
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason as Error);
    if (ms <= 0) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(signal.reason as Error);
      },
      { once: true },
    );
  });
}

/** A miss is not retryable: the same image will not match on a second try. */
function miss(reason: string): ExtractionTransportError {
  return new ExtractionTransportError(`replay: ${reason}`, undefined, { kind: 'bad_request' });
}

export class ReplayExtractionClient implements ExtractionClient {
  readonly mode = 'replay' as const;

  constructor(private readonly opts: ReplayClientOptions = {}) {}

  async extract(req: ExtractionRequest): Promise<ExtractionResponse> {
    const root = this.opts.root ?? RECORDINGS_ROOT;
    const set = this.opts.set ?? defaultSet();
    const page = req.pages[0];
    if (!page) throw miss('the request has no page');

    let index;
    try {
      index = await readIndex(set, root);
    } catch {
      throw miss(`recording set "${set}" is not readable`);
    }
    if (!index) throw miss(`no recording set "${set}"`);

    const dhash = await dhashOfBytes(page.bytes).catch(() => null);
    const key = resolveRecording(index, {
      scenario: this.opts.forcedScenario,
      stem: stemOf(page.fileName),
      sha256: sha256Hex(page.bytes),
      dhash,
    });
    const entry = key === null ? undefined : index.entries[key];
    if (key === null || !entry) throw miss('no recording for this image');

    let raw: unknown;
    try {
      raw = await loadRecordingRaw(set, entry, root);
    } catch {
      throw miss(`recording "${key}" is missing or unreadable`);
    }

    const waitMs = Math.max(0, Math.min(entry.latencyMs, this.opts.latencyMs ?? env.REPLAY_LATENCY_MS));
    await sleep(waitMs, req.signal);

    const recordedModel = (raw as { model?: unknown } | null)?.model;
    const usage: ExtractionUsage | null = entry.usage;
    return {
      raw,
      model: typeof recordedModel === 'string' && recordedModel.length > 0 ? recordedModel : index.model,
      usage,
      latencyMs: waitMs,
      provider: `replay:${entry.provider ?? 'unknown'}`,
      replay: true,
    };
  }
}

/**
 * EXTRACTION_FALLBACK=replay: the live client first; after a transport error the replay resolution is
 * tried for the same request and its answer is marked as replay. On a miss the ORIGINAL transport error
 * is rethrown, so queue retries and the failure reason still describe the live problem.
 *
 * Honest limit (RESEARCH section 2): this only helps images the resolver can match, that is file
 * uploads and seeded records. A camera photo of a printed page cannot match by hash, so the real in-pitch
 * fallback is the pre-processed inbox records (plan 03-10). A successful HTTP answer with unusable content
 * is not a transport error and stays the pipeline's retry decision.
 */
export class FallbackExtractionClient implements ExtractionClient {
  readonly mode = 'live' as const;

  constructor(
    private readonly live: ExtractionClient,
    private readonly replay: ExtractionClient,
  ) {}

  async extract(req: ExtractionRequest): Promise<ExtractionResponse> {
    try {
      return await this.live.extract(req);
    } catch (err) {
      if (!(err instanceof ExtractionTransportError)) throw err;
      try {
        const response = await this.replay.extract(req);
        log.warn({ cmrId: req.cmrId, errorKind: err.kind, status: err.status, provider: response.provider }, 'extraction.fallback');
        return response;
      } catch {
        throw err;
      }
    }
  }
}
