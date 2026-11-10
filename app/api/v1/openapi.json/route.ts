import { buildDocument } from '@/lib/api/v1/spec/build';

export const dynamic = 'force-static';
export const runtime = 'nodejs';

/**
 * The OpenAPI 3.1 document (FR-API-04). Public documentation, not data: it is built from the zod
 * schemas and static text only, so there is no authentication here (T-02-64).
 */
export function GET() {
  return Response.json(buildDocument(), { headers: { 'Cache-Control': 'public, max-age=300' } });
}
