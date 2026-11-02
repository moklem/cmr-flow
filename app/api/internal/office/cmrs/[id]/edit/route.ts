import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { editFields } from '@/lib/cmr/office-edit';

export const runtime = 'nodejs';

const params = z.object({ id: z.string().min(1).max(100) });
// The path must exist in FIELD_REGISTRY, be editable and the value must fit the registry type;
// that is checked in editFields (422 INVALID_EDIT). Here only the shape and the size.
const value = z.union([z.string().max(2000), z.number(), z.boolean(), z.null(), z.array(z.string().max(200)).max(50)]);
const body = z.object({
  edits: z.array(z.object({ path: z.string().min(1).max(120), value })).min(1).max(20),
});

export const POST = defineRoute({ auth: 'office', csrf: true, params, body }, async ({ params: p, body: b, user }) => {
  const result = await editFields(p.id, user, b.edits);
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
});
