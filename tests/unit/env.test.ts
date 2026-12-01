import { describe, expect, it } from 'vitest';
import { parseEnv } from '@/lib/env';

const base = { DATABASE_URL: 'postgresql://cmr:cmr@localhost:5433/cmr' };

describe('parseEnv', () => {
  it('defaults to mock mode with auto tool choice', () => {
    const env = parseEnv(base);
    expect(env.EXTRACTION_MODE).toBe('mock');
    expect(env.EXTRACTION_TOOL_CHOICE).toBe('auto');
    expect(env.RUN_WORKERS).toBe(true);
    expect(env.CONFIRM_THRESHOLD).toBe(0.85);
  });

  it('parses boolean strings correctly ("false" is false)', () => {
    const env = parseEnv({ ...base, RUN_WORKERS: 'false', ALLOW_DEMO_RESET: '1' });
    expect(env.RUN_WORKERS).toBe(false);
    expect(env.ALLOW_DEMO_RESET).toBe(true);
  });

  it('ignores the retired AUTO_APPROVE settings (an old .env or Render value is harmless, SPEC 24.4)', () => {
    const env = parseEnv({ ...base, AUTO_APPROVE: 'true', AUTO_APPROVE_THRESHOLD: '0.5' });
    expect(env).not.toHaveProperty('AUTO_APPROVE');
    expect(env).not.toHaveProperty('AUTO_APPROVE_THRESHOLD');
  });

  it('AUTO_APPROVE_MIN_MATCH defaults to 0.8, takes a number, and a value above 1 is allowed (switch off)', () => {
    expect(parseEnv(base).AUTO_APPROVE_MIN_MATCH).toBe(0.8);
    expect(parseEnv({ ...base, AUTO_APPROVE_MIN_MATCH: '' }).AUTO_APPROVE_MIN_MATCH).toBe(0.8);
    expect(parseEnv({ ...base, AUTO_APPROVE_MIN_MATCH: '0.9' }).AUTO_APPROVE_MIN_MATCH).toBe(0.9);
    expect(parseEnv({ ...base, AUTO_APPROVE_MIN_MATCH: '2' }).AUTO_APPROVE_MIN_MATCH).toBe(2);
    expect(() => parseEnv({ ...base, AUTO_APPROVE_MIN_MATCH: '-0.1' })).toThrow();
  });

  it('CONTACT_RETENTION_DAYS defaults to 90, accepts a positive integer, rejects 0 and negatives', () => {
    expect(parseEnv(base).CONTACT_RETENTION_DAYS).toBe(90);
    expect(parseEnv({ ...base, CONTACT_RETENTION_DAYS: '' }).CONTACT_RETENTION_DAYS).toBe(90);
    expect(parseEnv({ ...base, CONTACT_RETENTION_DAYS: '30' }).CONTACT_RETENTION_DAYS).toBe(30);
    expect(() => parseEnv({ ...base, CONTACT_RETENTION_DAYS: '0' })).toThrow();
    expect(() => parseEnv({ ...base, CONTACT_RETENTION_DAYS: '-1' })).toThrow();
  });

  it('TRUSTED_PROXY_HOPS defaults to 1, accepts 0 to 10, rejects negatives and fractions', () => {
    expect(parseEnv(base).TRUSTED_PROXY_HOPS).toBe(1);
    expect(parseEnv({ ...base, TRUSTED_PROXY_HOPS: '' }).TRUSTED_PROXY_HOPS).toBe(1);
    expect(parseEnv({ ...base, TRUSTED_PROXY_HOPS: '0' }).TRUSTED_PROXY_HOPS).toBe(0);
    expect(parseEnv({ ...base, TRUSTED_PROXY_HOPS: '2' }).TRUSTED_PROXY_HOPS).toBe(2);
    expect(() => parseEnv({ ...base, TRUSTED_PROXY_HOPS: '-1' })).toThrow();
    expect(() => parseEnv({ ...base, TRUSTED_PROXY_HOPS: '1.5' })).toThrow();
  });

  it('EXTRACT_MAX_SWEEPS defaults to 3, accepts 0 and positive integers, rejects negatives', () => {
    expect(parseEnv(base).EXTRACT_MAX_SWEEPS).toBe(3);
    expect(parseEnv({ ...base, EXTRACT_MAX_SWEEPS: '' }).EXTRACT_MAX_SWEEPS).toBe(3);
    expect(parseEnv({ ...base, EXTRACT_MAX_SWEEPS: '0' }).EXTRACT_MAX_SWEEPS).toBe(0);
    expect(parseEnv({ ...base, EXTRACT_MAX_SWEEPS: '5' }).EXTRACT_MAX_SWEEPS).toBe(5);
    expect(() => parseEnv({ ...base, EXTRACT_MAX_SWEEPS: '-1' })).toThrow();
  });

  it('route checker settings: unset gives undefined, true and undefined', () => {
    const env = parseEnv(base);
    expect(env.ORS_API_KEY).toBeUndefined();
    expect(env.EU_TRANSIT_OK).toBe(true);
    expect(env.RULES_STALE_DAYS).toBeUndefined();
    const empty = parseEnv({ ...base, ORS_API_KEY: '', EU_TRANSIT_OK: '', RULES_STALE_DAYS: '' });
    expect(empty.ORS_API_KEY).toBeUndefined();
    expect(empty.EU_TRANSIT_OK).toBe(true);
    expect(empty.RULES_STALE_DAYS).toBeUndefined();
  });

  it('route checker settings: explicit values are parsed', () => {
    const env = parseEnv({
      ...base,
      ORS_API_KEY: 'k',
      EU_TRANSIT_OK: 'false',
      RULES_STALE_DAYS: '30',
    });
    expect(env.ORS_API_KEY).toBe('k');
    expect(env.EU_TRANSIT_OK).toBe(false);
    expect(env.RULES_STALE_DAYS).toBe(30);
  });

  it('RULES_STALE_DAYS rejects 0, negatives and fractions', () => {
    expect(() => parseEnv({ ...base, RULES_STALE_DAYS: '0' })).toThrow();
    expect(() => parseEnv({ ...base, RULES_STALE_DAYS: '-1' })).toThrow();
    expect(() => parseEnv({ ...base, RULES_STALE_DAYS: '1.5' })).toThrow();
  });

  it('EXTRACTION_TIMEOUT_MS defaults to 60000, accepts 5000 to 180000, rejects outside', () => {
    expect(parseEnv(base).EXTRACTION_TIMEOUT_MS).toBe(60000);
    expect(parseEnv({ ...base, EXTRACTION_TIMEOUT_MS: '' }).EXTRACTION_TIMEOUT_MS).toBe(60000);
    expect(parseEnv({ ...base, EXTRACTION_TIMEOUT_MS: '5000' }).EXTRACTION_TIMEOUT_MS).toBe(5000);
    expect(parseEnv({ ...base, EXTRACTION_TIMEOUT_MS: '180000' }).EXTRACTION_TIMEOUT_MS).toBe(
      180000,
    );
    expect(() => parseEnv({ ...base, EXTRACTION_TIMEOUT_MS: '1000' })).toThrow();
    expect(() => parseEnv({ ...base, EXTRACTION_TIMEOUT_MS: '999999' })).toThrow();
  });

  it('EXTRACTION_REASONING is optional and accepts off, low, medium, high only', () => {
    expect(parseEnv(base).EXTRACTION_REASONING).toBeUndefined();
    expect(parseEnv({ ...base, EXTRACTION_REASONING: '' }).EXTRACTION_REASONING).toBeUndefined();
    for (const v of ['off', 'low', 'medium', 'high'] as const) {
      expect(parseEnv({ ...base, EXTRACTION_REASONING: v }).EXTRACTION_REASONING).toBe(v);
    }
    expect(() => parseEnv({ ...base, EXTRACTION_REASONING: 'max' })).toThrow();
  });

  it('EXTRACTION_DEBUG_ERRORS defaults to false', () => {
    expect(parseEnv(base).EXTRACTION_DEBUG_ERRORS).toBe(false);
    expect(parseEnv({ ...base, EXTRACTION_DEBUG_ERRORS: 'true' }).EXTRACTION_DEBUG_ERRORS).toBe(
      true,
    );
    expect(parseEnv({ ...base, EXTRACTION_DEBUG_ERRORS: '' }).EXTRACTION_DEBUG_ERRORS).toBe(false);
  });

  it('ARRIVAL_LINK_DAYS defaults to 7 and CAPTURE_LINK_DAYS to 90, integers 1 to 365', () => {
    expect(parseEnv(base).ARRIVAL_LINK_DAYS).toBe(7);
    expect(parseEnv(base).CAPTURE_LINK_DAYS).toBe(90);
    expect(
      parseEnv({ ...base, ARRIVAL_LINK_DAYS: '', CAPTURE_LINK_DAYS: '' }).CAPTURE_LINK_DAYS,
    ).toBe(90);
    expect(parseEnv({ ...base, ARRIVAL_LINK_DAYS: '1', CAPTURE_LINK_DAYS: '365' })).toMatchObject({
      ARRIVAL_LINK_DAYS: 1,
      CAPTURE_LINK_DAYS: 365,
    });
    for (const key of ['ARRIVAL_LINK_DAYS', 'CAPTURE_LINK_DAYS']) {
      expect(() => parseEnv({ ...base, [key]: '0' })).toThrow();
      expect(() => parseEnv({ ...base, [key]: '366' })).toThrow();
      expect(() => parseEnv({ ...base, [key]: '1.5' })).toThrow();
    }
  });

  it('rejects live mode without EXTRACTION_MODEL', () => {
    expect(() => parseEnv({ ...base, EXTRACTION_MODE: 'live' })).toThrow(/EXTRACTION_MODEL/);
    expect(() => parseEnv({ ...base, EXTRACTION_MODE: 'live', EXTRACTION_MODEL: '' })).toThrow();
  });

  it('accepts live mode with a model slug', () => {
    const env = parseEnv({
      ...base,
      EXTRACTION_MODE: 'live',
      EXTRACTION_MODEL: 'anthropic/claude-sonnet-5.5',
    });
    expect(env.EXTRACTION_MODEL).toBe('anthropic/claude-sonnet-5.5');
  });

  it('requires a 32+ char SESSION_SECRET in production only', () => {
    expect(() => parseEnv({ ...base, NODE_ENV: 'production' })).toThrow(/SESSION_SECRET/);
    expect(() => parseEnv({ ...base, NODE_ENV: 'production', SESSION_SECRET: 'short' })).toThrow();
    expect(() =>
      parseEnv({ ...base, NODE_ENV: 'production', SESSION_SECRET: 'x'.repeat(32) }),
    ).not.toThrow();
    expect(() => parseEnv({ ...base, NODE_ENV: 'development' })).not.toThrow();
  });

  it('does not require SESSION_SECRET during next build', () => {
    expect(() =>
      parseEnv({ ...base, NODE_ENV: 'production', NEXT_PHASE: 'phase-production-build' }),
    ).not.toThrow();
  });
});

describe('parseEnv replay mode (D-07)', () => {
  it('needs neither an API key nor a model', () => {
    const env = parseEnv({ ...base, EXTRACTION_MODE: 'replay' });
    expect(env.EXTRACTION_MODE).toBe('replay');
    expect(env.OPENROUTER_API_KEY).toBeUndefined();
    expect(env.EXTRACTION_MODEL).toBeUndefined();
  });

  it('live still requires a model', () => {
    expect(() => parseEnv({ ...base, EXTRACTION_MODE: 'live' })).toThrow(/EXTRACTION_MODEL/);
  });

  it('has defaults for the replay set, latency and fallback', () => {
    const env = parseEnv(base);
    expect(env.EXTRACTION_REPLAY_SET).toBeUndefined();
    expect(env.REPLAY_LATENCY_MS).toBe(1500);
    expect(env.EXTRACTION_FALLBACK).toBe('none');
    expect(parseEnv({ ...base, EXTRACTION_REPLAY_SET: '', REPLAY_LATENCY_MS: '', EXTRACTION_FALLBACK: '' }).REPLAY_LATENCY_MS).toBe(1500);
  });

  it('accepts a plain set name and rejects traversal and slashes', () => {
    expect(parseEnv({ ...base, EXTRACTION_REPLAY_SET: 'google__gemma-4.31b_it' }).EXTRACTION_REPLAY_SET).toBe('google__gemma-4.31b_it');
    for (const bad of ['../x', 'a/b', 'a\b', '..', '.hidden', 'a b']) {
      expect(() => parseEnv({ ...base, EXTRACTION_REPLAY_SET: bad }), bad).toThrow();
    }
  });

  it('bounds REPLAY_LATENCY_MS to 0..30000 and EXTRACTION_FALLBACK to none|replay', () => {
    expect(parseEnv({ ...base, REPLAY_LATENCY_MS: '0' }).REPLAY_LATENCY_MS).toBe(0);
    expect(parseEnv({ ...base, REPLAY_LATENCY_MS: '30000' }).REPLAY_LATENCY_MS).toBe(30000);
    expect(() => parseEnv({ ...base, REPLAY_LATENCY_MS: '30001' })).toThrow();
    expect(() => parseEnv({ ...base, REPLAY_LATENCY_MS: '-1' })).toThrow();
    expect(parseEnv({ ...base, EXTRACTION_FALLBACK: 'replay' }).EXTRACTION_FALLBACK).toBe('replay');
    expect(() => parseEnv({ ...base, EXTRACTION_FALLBACK: 'mock' })).toThrow();
  });
});
