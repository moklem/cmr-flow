import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { API_KEY_NAME_MAX, createApiKey } from '@/lib/api/v1/key-admin';

export const runtime = 'nodejs';

const body = z.object({ name: z.string().trim().min(1).max(API_KEY_NAME_MAX) });

/** Create an API key. The plaintext is in this response only (D-10). */
export const POST = defineRoute({ auth: 'office:admin', csrf: true, body }, async ({ body: b }) => {
  const created = await createApiKey({ name: b.name });
  return Response.json(created, { status: 201, headers: { 'Cache-Control': 'no-store' } });
});
