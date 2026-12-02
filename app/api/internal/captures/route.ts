import { z } from 'zod';
import { sha256Hex } from '@/lib/audit/canonical';
import { ApiError } from '@/lib/api/errors';
import { clientIp } from '@/lib/api/client-ip';
import { createRateLimiter } from '@/lib/api/rate-limit';
import { defineRoute } from '@/lib/api/define-route';
import { attestationWireSchema } from '@/lib/cmr/attestation';
import { createCmr } from '@/lib/cmr/service';
import { acceptMockScenario } from '@/lib/extraction';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { toArrivalMeta } from '@/lib/arrivals/logic';
import { resolveCaptureCredential } from '@/lib/office/arrivals';
import { log, summarizeError } from '@/lib/log';
import { MAX_PAGES, MAX_PAGE_BYTES, MAX_REQUEST_BYTES, readCappedBody, validatePage } from '@/lib/uploads/validate';
import type { CaptureMoment } from '@/generated/prisma/enums';

export const runtime = 'nodejs';

const MOMENTS: Record<'delivery_pod' | 'pickup' | 'terminal_arrival', CaptureMoment> = {
  delivery_pod: 'DELIVERY_POD',
  pickup: 'PICKUP',
  terminal_arrival: 'TERMINAL_ARRIVAL',
};

/** Header that carries the capture link token, so it can be checked before the body is read. */
const CAPTURE_TOKEN_HEADER = 'x-capture-token';

// 30 uploads per minute per client IP (times RATE_LIMIT_MULTIPLIER, 1 by default). A phone retries with 5 s, 15 s,
// 45 s ... backoff, so a real device stays far below this; a flood is answered before anything is
// read. Without a trusted client address (local dev, tests) there is no IP bucket (lib/api/client-ip.ts).
const limiter = createRateLimiter({ limit: 30 * env.RATE_LIMIT_MULTIPLIER, windowMs: 60_000 });

const optionalText = (max: number) => z.string().trim().min(1).max(max).optional();

const fields = z.object({
  captureKey: z.uuid(),
  // Optional here: the x-capture-token header is the credential (checked before the body is read).
  // A form value, when sent, must equal it.
  captureToken: z.string().min(1).max(200).optional(),
  moment: z.enum(['delivery_pod', 'pickup', 'terminal_arrival']),
  actorName: z.string().trim().min(1).max(80),
  deviceId: z.string().trim().min(1).max(80),
  locale: z.enum(['en', 'de', 'nl', 'pl']),
  pageSha256: z.array(z.string().regex(/^[0-9a-f]{64}$/)),
  qualityOverrides: z
    .array(
      z.object({
        page: z.number().int().min(1).max(MAX_PAGES),
        reason: z.string().max(200),
        metric: z.number().optional(),
      }),
    )
    .max(MAX_PAGES * 4),
  attestation: attestationWireSchema,
  orderHint: optionalText(80),
  mockScenario: optionalText(80),
});

/** JSON in a multipart text field. A missing value is `missing` (the schema decides whether that is allowed). */
function parseJsonField(name: string, raw: FormDataEntryValue | null, missing: unknown): unknown {
  if (raw === null || raw === '') return missing;
  if (typeof raw !== 'string') throw new ApiError(400, 'VALIDATION_ERROR', `${name} must be a JSON string`);
  try {
    return JSON.parse(raw);
  } catch {
    throw new ApiError(400, 'VALIDATION_ERROR', `${name} must be valid JSON`);
  }
}

export const POST = defineRoute({ auth: 'none' }, async ({ request }) => {
  // Cheap checks first (WR-01): rate limit, Content-Length, capture token. Only then is the body read.
  const ip = clientIp(request);
  if (ip) {
    const limited = limiter.hit('ip:' + ip);
    if (!limited.allowed) {
      throw new ApiError(429, 'RATE_LIMITED', 'Too many requests', undefined, {
        'Retry-After': String(limited.retryAfterSeconds),
      });
    }
  }

  // Content-Length is mandatory (browsers always send it for FormData fetches) and capped before
  // anything is read; the streamed cap below covers lying headers.
  const lengthHeader = request.headers.get('content-length');
  if (lengthHeader === null || !/^\d+$/.test(lengthHeader)) {
    throw new ApiError(411, 'LENGTH_REQUIRED', 'Content-Length header is required');
  }
  if (Number(lengthHeader) > MAX_REQUEST_BYTES) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'The upload is too large');
  }

  const headerToken = request.headers.get(CAPTURE_TOKEN_HEADER)?.trim();
  if (!headerToken || headerToken.length > 200) {
    throw new ApiError(400, 'VALIDATION_ERROR', `The ${CAPTURE_TOKEN_HEADER} header is required`);
  }
  // The token is a capture link (a location) or an arrival (one truck visit, SPEC 24.12).
  const credential = await resolveCaptureCredential(headerToken);
  if (!credential) {
    throw new ApiError(404, 'CAPTURE_LINK_INVALID', 'This capture link is not valid');
  }

  const capped = await readCappedBody(request, MAX_REQUEST_BYTES);
  let form: FormData;
  try {
    form = await capped.formData();
  } catch {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Body must be multipart/form-data');
  }

  const text = (name: string) => {
    const v = form.get(name);
    return typeof v === 'string' ? v : undefined;
  };
  const parsed = fields.parse({
    captureKey: text('captureKey'),
    captureToken: text('captureToken'),
    moment: text('moment'),
    actorName: text('actorName'),
    deviceId: text('deviceId'),
    locale: text('locale'),
    pageSha256: form.getAll('pageSha256').filter((v): v is string => typeof v === 'string'),
    qualityOverrides: parseJsonField('qualityOverrides', form.get('qualityOverrides'), []),
    // No default: a missing driver attestation is a 400 (SPEC 24.5).
    attestation: parseJsonField('attestation', form.get('attestation'), undefined),
    orderHint: text('orderHint'),
    mockScenario: text('mockScenario') ?? request.headers.get('x-mock-scenario') ?? undefined,
  });

  if (parsed.captureToken !== undefined && parsed.captureToken !== headerToken) {
    throw new ApiError(400, 'VALIDATION_ERROR', `captureToken must match the ${CAPTURE_TOKEN_HEADER} header`);
  }
  if (parsed.attestation.moment !== parsed.moment) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'attestation.moment must match moment');
  }

  const files = form.getAll('pages');
  if (files.length === 0 || files.some((f) => typeof f === 'string')) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'At least one page file is required');
  }
  const pages = files as File[];
  if (pages.length > MAX_PAGES) {
    throw new ApiError(422, 'TOO_MANY_PAGES', `At most ${MAX_PAGES} pages are accepted`);
  }
  if (parsed.pageSha256.length !== pages.length) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'pageSha256 must be given once per page');
  }

  const validated: { bytes: Uint8Array; mime: string; sha256: string; fileName?: string }[] = [];
  for (const [i, file] of pages.entries()) {
    if (file.size > MAX_PAGE_BYTES) {
      throw new ApiError(413, 'PAGE_TOO_LARGE', 'A page is larger than 10 MB');
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = await validatePage(bytes);
    const sha256 = sha256Hex(bytes);
    if (sha256 !== parsed.pageSha256[i]) {
      throw new ApiError(422, 'HASH_MISMATCH', `Page ${i + 1} was altered in transit`);
    }
    validated.push({ bytes, mime, sha256, fileName: file.name || undefined });
  }

  const { created, record } = await createCmr({
    captureKey: parsed.captureKey,
    captureLinkToken: credential.kind === 'link' ? headerToken : null,
    arrivalToken: credential.kind === 'arrival' ? headerToken : null,
    moment: MOMENTS[parsed.moment],
    actor: {
      kind: 'field_user',
      label: parsed.actorName,
      deviceId: parsed.deviceId,
      locale: parsed.locale,
      ip: clientIp(request),
    },
    pages: validated,
    meta: {
      qualityOverrides: parsed.qualityOverrides,
      attestation: {
        qualityOk: true,
        signed: true,
        moment: MOMENTS[parsed.attestation.moment],
        at: parsed.attestation.at,
      },
      // Only meaningful in mock mode; dropped (not stored) in live mode (T-01-32).
      mockScenario: acceptMockScenario(parsed.mockScenario),
      // An arrival decides the order itself: the phone's hint is not used for it.
      orderHint:
        credential.kind === 'arrival'
          ? credential.arrival.dsvOrderId
          : (parsed.orderHint ?? credential.link.orderHint ?? undefined),
      arrival: credential.kind === 'arrival' ? toArrivalMeta(credential.arrival) : undefined,
    },
  });

  if (created) {
    // Keeps the driver contact alive for the retention job (SPEC 24.8). Best effort: never fails a capture.
    try {
      await prisma.driverContact.updateMany({ where: { deviceId: parsed.deviceId }, data: { lastUsedAt: new Date() } });
    } catch (err) {
      log.warn({ err: summarizeError(err) }, 'could not refresh driver contact lastUsedAt');
    }
  }

  return Response.json(
    {
      publicId: record.publicId,
      statusToken: record.statusToken,
      statusUrl: `/status/${record.statusToken}`,
      viewUrl: `/v/${record.viewToken}`,
    },
    { status: created ? 201 : 200, headers: { 'Cache-Control': 'no-store' } },
  );
});
