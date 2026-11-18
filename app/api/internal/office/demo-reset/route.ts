import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { notFoundUnlessEnabled, performDemoReset } from '@/lib/demo/route';

export const runtime = 'nodejs';
// A reset truncates and re-seeds; the seeding extracts a few recorded answers, which is quick, but the
// request must not be cut by a default platform timeout.
export const maxDuration = 120;

// z.literal('RESET'): the typed confirmation word is the contract plan 03-13 documents.
const body = z.object({ confirm: z.literal('RESET') });

const guarded = defineRoute({ auth: 'office:admin', csrf: true, body }, ({ user }) => performDemoReset(user.username));

/**
 * Admin-only demo reset (D-16). Answers 404 unless ALLOW_DEMO_RESET=true (checked before auth and
 * body validation, so the endpoint is not advertised), then admin session, Origin check and the typed
 * word RESET. Response: { ok, seeded[], missing[], orders }.
 */
export async function POST(request: Request): Promise<Response> {
  return notFoundUnlessEnabled() ?? guarded(request);
}
