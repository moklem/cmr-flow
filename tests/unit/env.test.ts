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
    const env = parseEnv({ ...base, ORS_API_KEY: 'k', EU_TRANSIT_OK: 'false', RULES_STALE_DAYS: '30' });
    expect(env.ORS_API_KEY).toBe('k');
    expect(env.EU_TRANSIT_OK).toBe(false);
    expect(env.RULES_STALE_DAYS).toBe(30);
  });

  it('RULES_STALE_DAYS rejects 0, negatives and fractions', () => {
    expect(() => parseEnv({ ...base, RULES_STALE_DAYS: '0' })).toThrow();
    expect(() => parseEnv({ ...base, RULES_STALE_DAYS: '-1' })).toThrow();
    expect(() => parseEnv({ ...base, RULES_STALE_DAYS: '1.5' })).toThrow();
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
