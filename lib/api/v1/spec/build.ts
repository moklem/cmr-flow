import { OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { registry } from '@/lib/api/v1/spec/registry';
import { registerPaths } from '@/lib/api/v1/spec/paths';
import { registerWebhookEvents } from '@/lib/api/v1/spec/webhook-events';

// Only zod-only spec modules and the OpenAPI generator are imported here, so the document can be built
// without a database or environment (T-02-64). tests/unit/api/openapi.test.ts enforces this.

const DESCRIPTION = [
  'REST API of CMR Flow for DSV systems: read checked CMR records, upsert orders, approve or reject records, run the route check and receive signed webhook events.',
  'A scanned paper CMR is a verified digital copy. A CMR created in the app is a digital CMR (eCMR-ready). Route check output is advisory: Advisory, not legal advice.',
  'Authenticate every request with `Authorization: Bearer <key>`. Errors always use the shape `{"error": {"code", "message", "details?"}}`. The `webhooks` section describes the signed events DSV systems can subscribe to.',
  'Operations marked `x-status: planned` answer 501 until Module A ships. Events marked `x-status: reserved` can be subscribed to but do not fire yet.',
].join('\n\n');

let registered = false;

export function buildDocument() {
  if (!registered) {
    registered = true;
    registerPaths();
    registerWebhookEvents();
  }
  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: { title: 'CMR Flow API', version: '1.0.0', description: DESCRIPTION },
    servers: [{ url: '/api/v1' }],
    security: [{ bearerAuth: [] }],
  });
}
