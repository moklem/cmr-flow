import { z } from 'zod';
import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { clientIp } from '@/lib/api/client-ip';
import { clearLoginAttempts, reserveLoginAttempt } from '@/lib/auth/login-throttle';
import { verifyPassword } from '@/lib/auth/scrypt';
import { sessionSetCookie, signSession } from '@/lib/auth/session';
import { prisma } from '@/lib/db';

export const runtime = 'nodejs';

const body = z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(200) });

// A well-formed hash that matches no password. An unknown username still pays for one scrypt run,
// so unknown user and wrong password take the same time (T-01-45, no enumeration).
const DUMMY_HASH = `scrypt$16384$${Buffer.alloc(16, 7).toString('base64')}$${Buffer.alloc(64, 9).toString('base64')}`;

const invalid = () => new ApiError(401, 'INVALID_CREDENTIALS', 'Wrong username or password');

export const POST = defineRoute({ auth: 'none', csrf: true, body }, async ({ request, body: creds }) => {
  const ip = clientIp(request);
  // Counted before the first await, so parallel attempts cannot all pass the limit.
  reserveLoginAttempt(ip, creds.username);

  const user = await prisma.officeUser.findUnique({
    where: { username: creds.username },
    select: { id: true, username: true, role: true, passwordHash: true },
  });
  const ok = await verifyPassword(creds.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw invalid();

  clearLoginAttempts(ip, creds.username);
  const token = await signSession({ sub: user.id, username: user.username, role: user.role });
  return Response.json(
    { ok: true },
    { headers: { 'Set-Cookie': sessionSetCookie(token), 'Cache-Control': 'no-store' } },
  );
});
