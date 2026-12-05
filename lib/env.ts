import { z } from 'zod';

/** "true"/"false"/"1"/"0" (case-insensitive) to boolean. z.coerce.boolean would treat "false" as true. */
const bool = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v === '') return fallback;
      const s = v.trim().toLowerCase();
      if (s === 'true' || s === '1') return true;
      if (s === 'false' || s === '0') return false;
      ctx.addIssue({ code: 'custom', message: `expected true/false, got "${v}"` });
      return z.NEVER;
    });

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const num = (fallback: number) =>
  z.preprocess(emptyToUndefined, z.coerce.number().finite().default(fallback));

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    DATABASE_URL: z.string().min(1),
    APP_BASE_URL: z.string().url().default('http://localhost:3000'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    EXTRACTION_MODE: z.enum(['mock', 'live', 'replay']).default('mock'),
    EXTRACTION_MODEL: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
    EXTRACTION_TOOL_CHOICE: z.enum(['forced', 'auto']).default('auto'),
    OPENROUTER_API_KEY: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
    OPENROUTER_DATA_COLLECTION: z.preprocess(
      emptyToUndefined,
      z.enum(['allow', 'deny']).optional(),
    ),
    // Per-call timeout of the live extraction request in ms (5 s to 3 min, default 60 s = NFR-01 budget).
    EXTRACTION_TIMEOUT_MS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(5000).max(180000).default(60000),
    ),
    // Reasoning effort sent to OpenRouter. Only sent when set, because require_parameters is on and a
    // model without reasoning support would otherwise have no eligible endpoint. Unset = not sent.
    EXTRACTION_REASONING: z.preprocess(
      emptyToUndefined,
      z.enum(['off', 'low', 'medium', 'high']).optional(),
    ),
    // true = include the upstream error detail in the stored extraction failure (debugging only, never on the public demo).
    EXTRACTION_DEBUG_ERRORS: bool(false),
    MOCK_LATENCY_MS: num(1500),
    // Pitch switch (quick task 261202-pit). Mock mode only: every upload gets this fixture scenario
    // (fixtures/cmr-images/<name>.expected.json) whatever image was sent, so a room full of phones all
    // produce the prepared pitch record. Ignored in live and replay mode. Unset = scenario by file name.
    MOCK_FORCE_SCENARIO: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9_-]{0,79}$/)
        .optional(),
    ),
    // Multiplies the per-IP limits of the capture upload (30/min) and the public lookups (token pages 120,
    // status poll 300, files 60 per minute). A room full of phones on one Wi-Fi shares one IP, so the
    // pitch instance raises it (quick task 261202-pit). Default 1 = the limits as documented.
    RATE_LIMIT_MULTIPLIER: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100).default(1)),
    // Replay mode (D-07): recorded model answers from fixtures/recordings/<set>/. Set = directory name,
    // default is the sanitised EXTRACTION_MODEL, else 'default'. Letters, digits, dot, underscore, hyphen only.
    EXTRACTION_REPLAY_SET: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[a-z0-9._-]+$/i)
        .refine((v) => !v.startsWith('.'), 'must not start with a dot')
        .optional(),
    ),
    // Upper bound of the simulated model latency in replay mode, ms.
    REPLAY_LATENCY_MS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(0).max(30000).default(1500),
    ),
    // replay = after a live transport error, try the recorded answer for the same image (marked as replay).
    EXTRACTION_FALLBACK: z.preprocess(emptyToUndefined, z.enum(['none', 'replay']).default('none')),

    // Lifetime in days of the consignee arrival link and of a capture link (never unlimited by default).
    ARRIVAL_LINK_DAYS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(365).default(7),
    ),
    CAPTURE_LINK_DAYS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(365).default(90),
    ),

    DSV_ORDER_REF_REGEX: z.string().default('DSV-RD-\\d{4}-\\d{6}'),
    CONFIRM_THRESHOLD: num(0.85),
    // SPEC 24.15: minimum order match confidence (0 to 1) at which the system approves a record
    // automatically. Default 0.8. A value above 1 (for example 2) switches automatic approval off,
    // so every record goes to a clerk (demo switch).
    AUTO_APPROVE_MIN_MATCH: z.preprocess(emptyToUndefined, z.coerce.number().finite().min(0).default(0.8)),

    BACKOFFICE_USERS: z.string().default(''),
    SESSION_SECRET: z.preprocess(emptyToUndefined, z.string().optional()),

    // Number of trusted reverse proxies in front of the app. The client address is the Nth entry
    // from the right of x-forwarded-for (Render appends the real client address: 1). 0 = ignore the header.
    TRUSTED_PROXY_HOPS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(0).max(10).default(1),
    ),

    // How often the sweeper may re-enqueue one record that stays PROCESSING before it is marked
    // EXTRACTION_FAILED (caps the model spend of a record that never completes). 0 = never re-enqueue.
    EXTRACT_MAX_SWEEPS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(0).max(20).default(3),
    ),

    RUN_WORKERS: bool(true),
    RETENTION_DAYS: num(3650),
    CONTACT_RETENTION_DAYS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).default(90),
    ),
    ALLOW_DEMO_RESET: bool(false),
    // false = the demo reset leaves the inbox EMPTY instead of seeding the pre-processed records
    // (pitch of 2026-12-09, SPEC 24.16). Default true (the normal demo).
    DEMO_SEED_RECORDS: bool(true),
    // true = the demo reset also builds the pitch archive: 16 invented, already decided records over the
    // past four weeks, for showing search and the audit trail (SPEC 24.17). Default false.
    DEMO_ARCHIVE_RECORDS: bool(false),

    // Route checker. Absent ORS_API_KEY means the provider chain goes straight to recorded fixtures
    // and countries_only. EU_TRANSIT_OK is SPEC 11.3 rule R3. RULES_STALE_DAYS overrides
    // data/route-rules-meta.json staleAfterDays.
    ORS_API_KEY: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
    EU_TRANSIT_OK: bool(true),
    RULES_STALE_DAYS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).optional()),

    RESEND_API_KEY: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
    MAIL_FROM: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
  })
  .superRefine((v, ctx) => {
    if (v.EXTRACTION_MODE === 'live' && !v.EXTRACTION_MODEL) {
      ctx.addIssue({
        code: 'custom',
        path: ['EXTRACTION_MODEL'],
        message: 'EXTRACTION_MODEL is required when EXTRACTION_MODE=live',
      });
    }
  });

export type Env = z.infer<typeof schema>;

export type EnvSource = Record<string, string | undefined>;

/**
 * Parse an env source. SESSION_SECRET (min 32 chars) is required in production, except during
 * `next build` where runtime secrets are not available.
 */
export function parseEnv(source: EnvSource): Env {
  const parsed = schema.parse(source);
  const building = source.NEXT_PHASE === 'phase-production-build';
  if (parsed.NODE_ENV === 'production' && !building) {
    if (!parsed.SESSION_SECRET || parsed.SESSION_SECRET.length < 32) {
      throw new Error('SESSION_SECRET (at least 32 characters) is required in production');
    }
  }
  return parsed;
}

let cached: Env | undefined;

/** Typed env, parsed lazily on first property access (keeps `next build` independent of runtime env). */
export const env: Env = new Proxy({} as Env, {
  get(_target, prop) {
    cached ??= parseEnv(process.env);
    return cached[prop as keyof Env];
  },
});
