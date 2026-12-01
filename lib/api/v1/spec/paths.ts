import { z } from 'zod';
import type { RouteConfig } from '@asteasolutions/zod-to-openapi';
import { registry, registerSchemas } from '@/lib/api/v1/spec/registry';
import { orderParamsSchema } from '@/lib/api/v1/spec/orders';
import { cmrFileParamsSchema, cmrListQuerySchema, cmrParamsSchema } from '@/lib/api/v1/spec/cmrs';
import { createCmrBodySchema } from '@/lib/api/v1/spec/actions';
import { webhookParamsSchema } from '@/lib/api/v1/spec/webhooks';

// One registerPath per method and path of SPEC 13. tests/unit/api/openapi.test.ts compares this list
// with the route files on disk, so a new route without a registration fails the build (T-02-66).

type Responses = RouteConfig['responses'];

const json = <T extends z.ZodType>(schema: T) => ({ 'application/json': { schema } });

export function registerPaths(): void {
  const s = registerSchemas();
  const bearer = [{ bearerAuth: [] as string[] }];

  const error = (description: string) => ({ description, content: json(s.Error) });
  const common: Responses = {
    '401': error('Missing, unknown or revoked API key (always the same body).'),
    '429': error('Rate limit exceeded (120 requests per minute per key). See the `Retry-After` header.'),
  };
  const withCommon = (responses: Responses): Responses => ({ ...responses, ...common });
  const notFound = (what: string) => error(`${what} not found.`);
  const planned501 = error(
    'Not implemented yet: planned for Phase 3 (Module A, creating digital CMRs). The `details.plannedPhase` field says when.',
  );
  const idParams = cmrParamsSchema.extend({
    id: z.string().openapi({ description: 'The CMR record id (the `id` of a list item, `cmrId` in webhooks).' }),
  });

  registry.registerPath({
    method: 'get',
    path: '/orders/{dsvOrderId}',
    summary: 'Read an order with its proof-of-delivery status',
    description:
      '`podStatus` is NONE until a delivery proof (box 24) is captured, CAPTURED while it waits for review and APPROVED once a clerk, or the automatic approval rule (order match of at least 0.80, no hard-stop flag), approved it. Only APPROVED should trigger invoicing and subcontractor payment.',
    tags: ['Orders'],
    security: bearer,
    request: { params: orderParamsSchema },
    responses: withCommon({
      '200': { description: 'The order.', content: json(s.Order) },
      '404': notFound('Order'),
    }),
  });

  registry.registerPath({
    method: 'post',
    path: '/orders',
    summary: 'Create or update an order (upsert by dsvOrderId)',
    description:
      'Full-replace semantics: optional fields that are left out are cleared, `dangerousGoods` defaults to false and `consigneeAcceptsDigital` to true. `podStatus` is never an input; it is derived from the linked delivery proofs.',
    tags: ['Orders'],
    security: bearer,
    request: { body: { required: true, content: json(s.OrderUpsert) } },
    responses: withCommon({
      '200': { description: 'The order existed and was updated.', content: json(s.Order) },
      '201': { description: 'The order was created.', content: json(s.Order) },
      '400': error('The body does not match the schema (`VALIDATION_ERROR`).'),
      '422': error('A country code is unknown (`UNKNOWN_COUNTRY`).'),
    }),
  });

  registry.registerPath({
    method: 'post',
    path: '/arrivals',
    summary: 'Create the individual QR code of a truck visit (arrival at a terminal)',
    description:
      'The integration point for the gate system. Send the order number and the terminal (and gate) the driver must go to. The response carries the driver link and its QR code (`qrPngDataUrl`). The driver scans it, sees the terminal and gate, and after the CMR is signed taps one button to take a picture of it; the picture arrives already linked to this order and a clerk still reviews it. Each call creates a new code for one visit. A code works until `expiresAt` (if given, otherwise 7 days after creation by default) or until it is revoked in the back office. `orderKnown` is false when CMR Flow has no order with that number: the code still works and the picture is matched by hand.',
    tags: ['Arrivals'],
    security: bearer,
    request: { body: { required: true, content: json(s.ArrivalCreate) } },
    responses: withCommon({
      '201': { description: 'The arrival with its link and QR code.', content: json(s.ArrivalCreated) },
      '400': error('The body does not match the schema (`VALIDATION_ERROR`).'),
      '422': error('`expiresAt` is not in the future (`EXPIRY_IN_PAST`).'),
    }),
  });

  registry.registerPath({
    method: 'get',
    path: '/cmrs',
    summary: 'Changes feed of CMR records',
    description:
      'Ordered by (updatedAt, id) ascending with an opaque keyset cursor: store `nextCursor` and pass it back as `cursor` to read only what changed. Filter by `status`, `flag`, `origin`, `dsvOrderId` (the DSV order number) and `since`.',
    tags: ['CMRs'],
    security: bearer,
    request: { query: cmrListQuerySchema },
    responses: withCommon({
      '200': { description: 'A page of records.', content: json(s.CmrList) },
      '400': error('A query parameter or the cursor is invalid (`VALIDATION_ERROR`).'),
    }),
  });

  registry.registerPath({
    method: 'post',
    path: '/cmrs',
    summary: 'Create a digital CMR from an order (planned)',
    description:
      'Planned for Module A in Phase 3. Today it authenticates the key and answers 501 `NOT_IMPLEMENTED`.',
    tags: ['CMRs'],
    security: bearer,
    // Not `x-status` inside a typed field: the generator copies unknown `x-` keys onto the operation.
    ...({ 'x-status': 'planned' } as Record<string, unknown>),
    request: { body: { required: true, content: json(createCmrBodySchema) } },
    responses: withCommon({ '501': planned501 }),
  });

  registry.registerPath({
    method: 'get',
    path: '/cmrs/{id}',
    summary: 'Read one CMR record',
    description:
      'The record with its current fields (each with confidence), flags, route check, order match, integrity head and file list. A scanned paper CMR is a verified digital copy; a digital record is a digital CMR (eCMR-ready).',
    tags: ['CMRs'],
    security: bearer,
    request: { params: idParams },
    responses: withCommon({
      '200': { description: 'The record.', content: json(s.CmrFull) },
      '404': notFound('Record'),
    }),
  });

  registry.registerPath({
    method: 'get',
    path: '/cmrs/{id}/versions',
    summary: 'List the version history of a record',
    description: 'Every change is a new version; earlier versions are never altered.',
    tags: ['CMRs'],
    security: bearer,
    request: { params: idParams },
    responses: withCommon({
      '200': {
        description: 'All versions, oldest first.',
        content: json(z.object({ items: z.array(s.Version) })),
      },
      '404': notFound('Record'),
    }),
  });

  registry.registerPath({
    method: 'get',
    path: '/cmrs/{id}/events',
    summary: 'List the hash-chained audit events of a record',
    description:
      'Each event carries `prevHash` and `hash`. Payloads are only included for approved, rejected, reopened, matched, flag_added, route_checked and route_override events; names and free text never leave.',
    tags: ['CMRs'],
    security: bearer,
    request: { params: idParams },
    responses: withCommon({
      '200': { description: 'All events, oldest first.', content: json(z.object({ items: z.array(s.Event) })) },
      '404': notFound('Record'),
    }),
  });

  registry.registerPath({
    method: 'get',
    path: '/cmrs/{id}/verify',
    summary: 'Re-check the integrity of a record',
    description:
      'Recomputes the audit chain, the version hashes and the stored file hashes. `valid: false` names the first broken event in `brokenAtSeq`.',
    tags: ['CMRs'],
    security: bearer,
    request: { params: idParams },
    responses: withCommon({
      '200': { description: 'The integrity result.', content: json(s.Verify) },
      '404': notFound('Record'),
    }),
  });

  registry.registerPath({
    method: 'get',
    path: '/cmrs/{id}/files/{fileId}',
    summary: 'Download a stored file',
    description:
      'The exact bytes that were stored, as an attachment, with the stored MIME type and `ETag: "<sha256>"`. `fileId` is a file `id` from the record.',
    tags: ['CMRs'],
    security: bearer,
    request: { params: cmrFileParamsSchema },
    responses: withCommon({
      '200': {
        description: 'The file.',
        content: { 'application/octet-stream': { schema: z.string().openapi({ type: 'string', format: 'binary' }) } },
      },
      '404': notFound('Record or file'),
    }),
  });

  registry.registerPath({
    method: 'get',
    path: '/cmrs/{id}/pdf',
    summary: 'Download a PDF of a digital CMR (planned)',
    description: 'Planned for Module A in Phase 3. Today it authenticates the key and answers 501 `NOT_IMPLEMENTED`.',
    tags: ['CMRs'],
    security: bearer,
    ...({ 'x-status': 'planned' } as Record<string, unknown>),
    request: { params: idParams },
    responses: withCommon({ '501': planned501 }),
  });

  registry.registerPath({
    method: 'post',
    path: '/cmrs/{id}/approve',
    summary: 'Approve a record (same rules as the back-office clerk)',
    description:
      'The decision is audited as an API client with the key name. A record with blocking flags cannot be approved. Approving an approved record is a no-op that returns 200.',
    tags: ['Review'],
    security: bearer,
    request: { params: idParams, body: { required: false, content: json(s.ApproveBody) } },
    responses: withCommon({
      '200': { description: 'The record after approval.', content: json(s.CmrFull) },
      '404': notFound('Record'),
      '409': error('The record is still processing (`NOT_REVIEWABLE`).'),
      '422': error('The record has blocking flags (`BLOCKING_FLAGS`).'),
    }),
  });

  registry.registerPath({
    method: 'post',
    path: '/cmrs/{id}/reject',
    summary: 'Reject a record with a reason',
    tags: ['Review'],
    security: bearer,
    request: { params: idParams, body: { required: true, content: json(s.RejectBody) } },
    responses: withCommon({
      '200': { description: 'The record after rejection.', content: json(s.CmrFull) },
      '400': error('The reason is missing or not 3 to 500 characters (`VALIDATION_ERROR`).'),
      '404': notFound('Record'),
      '409': error('The record is still processing (`NOT_REVIEWABLE`).'),
    }),
  });

  registry.registerPath({
    method: 'post',
    path: '/route-check',
    summary: 'Check whether a trip can run on the digital CMR alone',
    description:
      'Stateless and advisory: nothing is stored. The verdict depends on the countries crossed, the transport date and the dated rules data. Advisory, not legal advice.',
    tags: ['Route check'],
    security: bearer,
    request: { body: { required: true, content: json(s.RouteCheckRequest) } },
    responses: withCommon({
      '200': { description: 'The verdict with reasons and flags.', content: json(s.RouteCheckResult) },
      '400': error('The body does not match the schema (`VALIDATION_ERROR`).'),
      '422': error('A country code is unknown (`UNKNOWN_COUNTRY`).'),
    }),
  });

  registry.registerPath({
    method: 'post',
    path: '/webhooks',
    summary: 'Register a webhook subscription',
    description:
      'The signing `secret` is returned only in this response. The URL is checked against private and local addresses (HTTPS only outside development). At most 20 active subscriptions. See the `webhooks` section for delivery semantics.',
    tags: ['Webhooks'],
    security: bearer,
    request: { body: { required: true, content: json(s.WebhookCreate) } },
    responses: withCommon({
      '201': { description: 'The subscription including its secret.', content: json(s.WebhookCreated) },
      '400': error('The body does not match the schema (`VALIDATION_ERROR`).'),
      '422': error('The URL is not allowed (`URL_NOT_ALLOWED`) or 20 subscriptions are already active (`LIMIT_REACHED`).'),
    }),
  });

  registry.registerPath({
    method: 'get',
    path: '/webhooks',
    summary: 'List active webhook subscriptions',
    description: 'Secrets are never listed.',
    tags: ['Webhooks'],
    security: bearer,
    responses: withCommon({
      '200': { description: 'Active subscriptions.', content: json(z.object({ items: z.array(s.Webhook) })) },
    }),
  });

  registry.registerPath({
    method: 'delete',
    path: '/webhooks/{id}',
    summary: 'Delete a webhook subscription',
    description: 'A deleted subscription receives no new deliveries.',
    tags: ['Webhooks'],
    security: bearer,
    request: { params: webhookParamsSchema },
    responses: withCommon({
      '200': { description: 'Deleted.', content: json(z.object({ id: z.string(), deleted: z.literal(true) })) },
      '404': notFound('Subscription'),
    }),
  });
}
