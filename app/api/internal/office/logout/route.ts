import { defineRoute } from '@/lib/api/define-route';
import { sessionClearCookie } from '@/lib/auth/session';

export const runtime = 'nodejs';

/** Clears the session cookie. Idempotent, so it needs no session of its own. */
export const POST = defineRoute({ auth: 'none', csrf: true }, async () =>
  Response.json({ ok: true }, { headers: { 'Set-Cookie': sessionClearCookie(), 'Cache-Control': 'no-store' } }),
);
