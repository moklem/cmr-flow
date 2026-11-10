import '@/lib/api/v1/spec/openapi-init';
import type { z } from 'zod';
import { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { arrivalCreatedSchema, arrivalCreateSchema } from '@/lib/arrivals/schema';
import { cmrFieldsSchema } from '@/lib/cmr/schema';
import { errorBodySchema } from '@/lib/api/v1/spec/common';
import { orderSchema } from '@/lib/api/v1/spec/orders';
import { orderUpsertSchema } from '@/lib/api/v1/spec/orders-write';
import {
  cmrFullSchema,
  cmrListSchema,
  cmrSummarySchema,
  eventSchema,
  versionSchema,
  verifySchema,
} from '@/lib/api/v1/spec/cmrs';
import { approveBodySchema, rejectBodySchema } from '@/lib/api/v1/spec/actions';
import { routeCheckApiResultSchema, routeCheckRequestSchema } from '@/lib/api/v1/spec/route-check';
import { webhookCreateSchema, webhookCreatedSchema, webhookSchema } from '@/lib/api/v1/spec/webhooks';

// Zod-only imports: the document is generated without a database or env (T-02-64).

export const registry = new OpenAPIRegistry();

/**
 * Register a named schema. zod 4 schemas only carry the openapi method when they were created after the
 * extension ran, and in a long-lived server process another route can import the same spec module
 * first. Cloning creates a fresh instance (same definition) that always has the method, so the
 * document does not depend on module evaluation order.
 */
function reg<T extends z.ZodType>(name: string, schema: T): T {
  return registry.register(name, schema.clone() as T);
}

let registered: ReturnType<typeof build> | null = null;

function build() {
  registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    description:
      'An API key as issued to DSV IT, sent as `Authorization: Bearer cmr_...`. Keys are shown once at creation and stored only as a SHA-256 hash.',
  });

  const CmrFields = reg('CmrFields', cmrFieldsSchema);
  return {
    Error: reg('Error', errorBodySchema),
    Order: reg('Order', orderSchema),
    OrderUpsert: reg('OrderUpsert', orderUpsertSchema),
    CmrSummary: reg('CmrSummary', cmrSummarySchema),
    CmrList: reg('CmrList', cmrListSchema),
    CmrFull: reg('CmrFull', cmrFullSchema.extend({ fields: CmrFields.nullable() })),
    Version: reg('Version', versionSchema.extend({ data: CmrFields.nullable() })),
    Event: reg('Event', eventSchema),
    Verify: reg('Verify', verifySchema),
    ApproveBody: reg('ApproveBody', approveBodySchema),
    RejectBody: reg('RejectBody', rejectBodySchema),
    RouteCheckRequest: reg('RouteCheckRequest', routeCheckRequestSchema),
    RouteCheckResult: reg('RouteCheckResult', routeCheckApiResultSchema),
    Webhook: reg('Webhook', webhookSchema),
    WebhookCreate: reg('WebhookCreate', webhookCreateSchema),
    WebhookCreated: reg('WebhookCreated', webhookCreatedSchema),
    ArrivalCreate: reg('ArrivalCreate', arrivalCreateSchema),
    ArrivalCreated: reg('ArrivalCreated', arrivalCreatedSchema),
  };
}

/** Registers the shared named schemas once (idempotent) and returns them for the path registrations. */
export function registerSchemas() {
  registered ??= build();
  return registered;
}
