import '@/lib/api/v1/spec/openapi-init';
import { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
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

let registered: ReturnType<typeof build> | null = null;

function build() {
  registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    description:
      'An API key as issued to DSV IT, sent as `Authorization: Bearer cmr_...`. Keys are shown once at creation and stored only as a SHA-256 hash.',
  });

  const CmrFields = registry.register('CmrFields', cmrFieldsSchema);
  return {
    Error: registry.register('Error', errorBodySchema),
    Order: registry.register('Order', orderSchema),
    OrderUpsert: registry.register('OrderUpsert', orderUpsertSchema),
    CmrSummary: registry.register('CmrSummary', cmrSummarySchema),
    CmrList: registry.register('CmrList', cmrListSchema),
    CmrFull: registry.register('CmrFull', cmrFullSchema.extend({ fields: CmrFields.nullable() })),
    Version: registry.register('Version', versionSchema.extend({ data: CmrFields.nullable() })),
    Event: registry.register('Event', eventSchema),
    Verify: registry.register('Verify', verifySchema),
    ApproveBody: registry.register('ApproveBody', approveBodySchema),
    RejectBody: registry.register('RejectBody', rejectBodySchema),
    RouteCheckRequest: registry.register('RouteCheckRequest', routeCheckRequestSchema),
    RouteCheckResult: registry.register('RouteCheckResult', routeCheckApiResultSchema),
    Webhook: registry.register('Webhook', webhookSchema),
    WebhookCreate: registry.register('WebhookCreate', webhookCreateSchema),
    WebhookCreated: registry.register('WebhookCreated', webhookCreatedSchema),
  };
}

/** Registers the shared named schemas once (idempotent) and returns them for the path registrations. */
export function registerSchemas() {
  registered ??= build();
  return registered;
}
