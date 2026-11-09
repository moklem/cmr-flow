import { describe, expect, it } from 'vitest';
import { summarizeError } from '@/lib/log';

describe('summarizeError (WR-05)', () => {
  it('keeps the name, the code and a short message, and no stack text', () => {
    const err = Object.assign(new Error('connection terminated unexpectedly'), { code: 'ECONNRESET' });
    const s = summarizeError(err);
    expect(s).toMatchObject({ name: 'Error', code: 'ECONNRESET', message: 'connection terminated unexpectedly' });
    expect(JSON.stringify(s)).not.toContain('Error: connection');
  });

  it('only the first message line is kept: a Prisma-style message loses its arguments', () => {
    const msg = [
      '',
      'Invalid `prisma.driverContact.upsert()` invocation in',
      '/app/route.ts:59:30',
      '  create: {',
      '    value: "+491705550199",',
      '    email: "driver@example.com"',
      '  }',
    ].join('\n');
    const s = summarizeError(Object.assign(new Error(msg), { name: 'PrismaClientValidationError' }));
    const out = JSON.stringify(s);
    expect(s.name).toBe('PrismaClientValidationError');
    expect(s.message).toBe('Invalid `prisma.driverContact.upsert()` invocation in');
    expect(out).not.toContain('491705550199');
    expect(out).not.toContain('driver@example.com');
  });

  it('strips quoted values, e-mail addresses, long numbers and long tokens from the first line', () => {
    const e = new Error(
      'duplicate value "+491705550199" for driver@example.com / 491705550199 / ' + 'x'.repeat(60),
    );
    const s = summarizeError(e);
    expect(s.message).not.toMatch(/4917|@|x{40}/);
    expect(s.message.length).toBeLessThanOrEqual(200);
  });

  it('copes with non-Error values', () => {
    expect(summarizeError('+491705550199')).toEqual({ name: 'NonError', message: 'string' });
    expect(summarizeError(undefined).message).toBe('undefined');
  });

  it('keeps at most five stack frames', () => {
    const frames = summarizeError(new Error('x')).frames ?? [];
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.length).toBeLessThanOrEqual(5);
    expect(frames.every((f) => f.startsWith('at '))).toBe(true);
  });
});
