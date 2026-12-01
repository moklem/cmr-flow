import { z } from 'zod';
import { registry } from '@/lib/api/v1/spec/registry';
import { FIRING_EVENT_TYPES, RESERVED_EVENT_TYPES } from '@/lib/webhooks/events';
import { isoDateTime } from '@/lib/api/v1/spec/common';
import { cmrFlagSchema, originSchema, reviewStatusSchema } from '@/lib/api/v1/spec/cmrs';
import { podStatusSchema } from '@/lib/api/v1/spec/orders';

// The retry schedule mirrors lib/webhooks/schedule.ts (60, 120, 240, 480, 960, 1920 s). It is repeated as
// prose here because that module is not part of the zod-only import graph; the unit test compares both.

export const DELIVERY_DESCRIPTION = [
  'Each event is an HTTPS POST of the JSON body `{id, type, occurredAt, data}` to the subscribed URL.',
  'Headers: `X-CMR-Signature: t=<unix>,v1=<hex hmac_sha256(secret, t + "." + body)>` where `t` is the send time in seconds and `body` is the raw request body exactly as received; `X-CMR-Event` (the event type), `X-CMR-Event-Id` (the same value as `id`) and `X-CMR-Delivery` (the delivery attempt record).',
  'Verify the signature over the raw body and reject a `t` older than 300 seconds.',
  'Any 2xx answer within the timeout acknowledges the delivery. Anything else is retried: 7 attempts in total, waiting 60, 120, 240, 480, 960 and 1920 seconds after each failed attempt.',
  'Delivery is at-least-once and not ordered. Deduplicate on `id` and order by `data.headSeq` (the position of the record in its audit chain).',
  '`data` is a fixed allow-list: the 13 base keys below plus the event extras. Names, contacts, extraction output and tokens never appear.',
].join('\n\n');

const eventBaseSchema = z.object({
  cmrId: z.string(),
  publicId: z.string(),
  reviewStatus: reviewStatusSchema,
  stage: z.enum(['CAPTURED', 'DRAFT', 'ISSUED', 'DELIVERED', 'CLOSED']),
  orderId: z.string().nullable(),
  dsvOrderId: z.string().nullable(),
  origin: originSchema,
  captureMoment: z.enum(['DELIVERY_POD', 'PICKUP', 'TERMINAL_ARRIVAL']).nullable(),
  podStatus: podStatusSchema.nullable(),
  podComplete: z.boolean(),
  flagCodes: z.array(z.string()),
  headSeq: z.number().int(),
  headHash: z.string(),
});

const extras: Record<(typeof FIRING_EVENT_TYPES)[number], z.ZodRawShape> = {
  'cmr.captured': { pageCount: z.number().int() },
  'cmr.extracted': { parseStatus: z.enum(['ok', 'partial']), flags: z.array(cmrFlagSchema) },
  'cmr.needs_review': { flags: z.array(cmrFlagSchema) },
  'cmr.flagged': {
    newFlags: z.array(z.object({ code: z.string(), severity: z.enum(['warn', 'block']) })),
  },
  // decidedBy is 'office' (a clerk or an API client) or 'system' (automatic approval, SPEC 24.15, with the match score).
  'cmr.approved': { decidedBy: z.string(), decidedAt: isoDateTime, matchScore: z.number().optional() },
  'cmr.rejected': { decidedBy: z.string(), decidedAt: isoDateTime, reason: z.string() },
};

const summaries: Record<(typeof FIRING_EVENT_TYPES)[number], string> = {
  'cmr.captured': 'A photo of a paper CMR was received',
  'cmr.extracted': 'The AI reading of a record finished',
  'cmr.needs_review': 'A record is waiting for a human decision (match below the automatic approval threshold, a hard-stop flag, or reopened)',
  'cmr.flagged': 'New warning or blocking flags appeared on a record',
  'cmr.approved': 'A record was approved, by a clerk or automatically by the system (decidedBy)',
  'cmr.rejected': 'A record was rejected',
};

function envelope(type: string, extra: z.ZodRawShape) {
  return z.object({
    id: z.string().openapi({ description: 'Unique per event delivery payload; use it to deduplicate.' }),
    type: z.literal(type),
    occurredAt: isoDateTime,
    data: eventBaseSchema.extend(extra),
  });
}

const ack = { '200': { description: 'Any 2xx status acknowledges the delivery.' } };

let done = false;

export function registerWebhookEvents(): void {
  if (done) return;
  done = true;

  for (const type of FIRING_EVENT_TYPES) {
    registry.registerWebhook({
      method: 'post',
      path: type,
      summary: summaries[type],
      description: DELIVERY_DESCRIPTION,
      tags: ['Webhook events'],
      request: { body: { required: true, content: { 'application/json': { schema: envelope(type, extras[type]) } } } },
      responses: ack,
    });
  }

  for (const type of RESERVED_EVENT_TYPES) {
    registry.registerWebhook({
      method: 'post',
      path: type,
      summary: `Reserved: ${type} (never sent before Phase 3)`,
      description: `Reserved for Module A (digital CMRs, Phase 3). You may subscribe to it already, but it does not fire in this version.\n\n${DELIVERY_DESCRIPTION}`,
      tags: ['Webhook events'],
      ...({ 'x-status': 'reserved' } as Record<string, unknown>),
      request: { body: { required: true, content: { 'application/json': { schema: envelope(type, {}) } } } },
      responses: ack,
    });
  }
}
