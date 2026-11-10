import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { applyTransitOverride, resetTransitOverride, runRouteCheck } from '@/lib/route/record';

export const runtime = 'nodejs';

const params = z.object({ id: z.string().min(1).max(100) });
// Codes are checked against the known country list in applyTransitOverride (422 UNKNOWN_COUNTRY);
// the reason is optional and at most 200 characters (422 REASON_TOO_LONG).
const body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('rerun') }),
  z.object({
    action: z.literal('override'),
    transit: z.array(z.string().regex(/^[A-Za-z]{2}$/)).max(20),
    reason: z.string().max(200).optional(),
  }),
  z.object({ action: z.literal('reset') }),
]);

/**
 * Re-run, override or reset the route check of a record (FR-R-04, D-08, D-19). The result is
 * stored through the kernel as an audit event and never touches the review decision. The office UI
 * gets the stored result including the override author and reason.
 */
export const POST = defineRoute({ auth: 'office', csrf: true, params, body }, async ({ params: p, body: b, user }) => {
  const result =
    b.action === 'rerun'
      ? await runRouteCheck(p.id, { trigger: 'rerun', actor: { kind: 'office_user', label: user.username } })
      : b.action === 'override'
        ? await applyTransitOverride(p.id, user, { transit: b.transit, reason: b.reason ?? '' })
        : await resetTransitOverride(p.id, user);
  return Response.json(
    { routeCheck: result.result, routeVerdict: result.result.verdict, changed: result.changed },
    { headers: { 'Cache-Control': 'no-store' } },
  );
});
