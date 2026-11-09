import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL ?? 'postgresql://cmr:cmr@localhost:5433/cmr_test';
process.env.DATABASE_URL = url;
process.env.APP_BASE_URL = 'http://localhost:3000';
process.env.TRUSTED_PROXY_HOPS = '1';

const { POST } = await import('@/app/api/internal/office/login/route');

const uniq = () => randomBytes(5).toString('hex');

function login(username: string, headers: Record<string, string> = {}): Promise<Response> {
  return POST(
    new Request('http://localhost:3000/api/internal/office/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', ...headers },
      body: JSON.stringify({ username, password: 'definitely-wrong' }),
    }),
  );
}

const statuses = (rs: Response[]) => rs.map((r) => r.status).sort();

describe('POST /api/internal/office/login throttle (WR-02)', () => {
  it('parallel wrong attempts from one address: only the first five run, the rest get 429', async () => {
    const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
    const rs = await Promise.all(Array.from({ length: 12 }, () => login('nobody-' + uniq(), { 'x-forwarded-for': ip })));
    expect(statuses(rs).filter((s) => s === 401)).toHaveLength(5);
    expect(statuses(rs).filter((s) => s === 429)).toHaveLength(7);
    const blocked = rs.find((r) => r.status === 429)!;
    expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe('LOGIN_THROTTLED');
  });

  it('rotating a client-sent leading x-forwarded-for entry does not give a fresh bucket', async () => {
    const real = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
    const out: number[] = [];
    for (let i = 0; i < 7; i++) {
      const r = await login('nobody-' + uniq(), { 'x-forwarded-for': `10.0.0.${i}, ${real}` });
      out.push(r.status);
    }
    expect(out.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(out.slice(5)).toEqual([429, 429]);
  });

  it('requests without a client address do not share one bucket: they are limited per username', async () => {
    const a = 'user-a-' + uniq();
    const first = [];
    for (let i = 0; i < 10; i++) first.push((await login(a)).status);
    expect(first.every((s) => s === 401)).toBe(true);
    expect((await login(a)).status).toBe(429);
    // another username without an address is not locked out by the first one
    expect((await login('user-b-' + uniq())).status).toBe(401);
  });
});
