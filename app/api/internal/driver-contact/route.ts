import { ApiError, errorResponse } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { clientIp } from '@/lib/api/client-ip';
import { createRateLimiter } from '@/lib/api/rate-limit';
import { contactBodySchema, normalizeContact } from '@/lib/contact/normalize';
import { prisma } from '@/lib/db';

export const runtime = 'nodejs';

// 10 requests per 10 minutes per client IP (T-j72-03). The device id is client-chosen and is not part
// of the key. Without a trusted client address the key is the status token. A confirmed contact is sent once, plus
// silent re-sends on later receipts, so this is generous for a real phone.
const limiter = createRateLimiter({ limit: 10, windowMs: 10 * 60_000 });

function rateKey(request: Request, statusToken: string): string {
  const ip = clientIp(request);
  return ip ? `ip:${ip}` : `token:${statusToken}`;
}

const NOT_FOUND = () => new ApiError(404, 'NOT_FOUND', 'Not found');

/**
 * Save or replace the contact of one device (SPEC 24.8). Like the other field endpoints it uses
 * auth 'none' and no CSRF check: the credentials are the capture's statusToken plus the device id
 * that made that capture. A JSON content type is required, which blocks simple cross-site form
 * posts. The contact is stored in DriverContact only: never in the audit log, a version, a
 * webhook or any response. The value is not echoed and not logged.
 */
const handler = defineRoute({ auth: 'none', body: contactBodySchema }, async ({ request, body }) => {
  const limited = limiter.hit(rateKey(request, body.statusToken));
  if (!limited.allowed) {
    const res = errorResponse(new ApiError(429, 'RATE_LIMITED', 'Too many requests'));
    res.headers.set('Retry-After', String(limited.retryAfterSeconds));
    return res;
  }

  const record = await prisma.cmrRecord.findUnique({
    where: { statusToken: body.statusToken },
    select: { id: true },
  });
  if (!record) throw NOT_FOUND();

  // The device that made the capture is the only one allowed to attach a contact to its record.
  // Unknown token and foreign device give the same 404 (no oracle).
  const captured = await prisma.auditEvent.findFirst({
    where: { cmrId: record.id, type: 'captured' },
    orderBy: { seq: 'asc' },
    select: { actor: true },
  });
  const actor = captured?.actor as { ref?: unknown } | null | undefined;
  const ref = actor && typeof actor.ref === 'string' ? actor.ref : null;
  const profile = ref ? await prisma.actorProfile.findUnique({ where: { id: ref }, select: { deviceId: true } }) : null;
  if (!profile?.deviceId || profile.deviceId !== body.deviceId) throw NOT_FOUND();

  const normalized = normalizeContact(body.channel, body.value);
  if (!normalized.ok) throw new ApiError(400, 'VALIDATION_ERROR', normalized.reason);

  const now = new Date();
  await prisma.driverContact.upsert({
    where: { deviceId: body.deviceId },
    create: { deviceId: body.deviceId, channel: body.channel, value: normalized.value, lastUsedAt: now },
    update: { channel: body.channel, value: normalized.value, lastUsedAt: now },
  });

  return Response.json({ saved: true, channel: body.channel }, { headers: { 'Cache-Control': 'no-store' } });
});

export async function POST(request: Request, ctx?: { params?: Promise<Record<string, string>> }): Promise<Response> {
  const type = request.headers.get('content-type') ?? '';
  if (!/^application\/json\b/i.test(type)) {
    return errorResponse(new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json'));
  }
  return handler(request, ctx);
}
