import type { Job } from 'pg-boss';
import { z } from 'zod';
import { log, summarizeError } from '@/lib/log';
import { runRouteCheck } from '@/lib/route/record';

const payload = z.object({ cmrId: z.string().min(1), trigger: z.enum(['extracted', 'linked']) });

/**
 * pg-boss handler for the `route` queue (D-23). The check is advisory: a provider or check error
 * is logged and swallowed, never rethrown, so pg-boss does not retry in a storm and a failing
 * provider can neither fail extraction nor an edit. The clerk can Re-run the check.
 */
export async function routeHandler(jobs: Job<object>[]): Promise<void> {
  for (const job of jobs) {
    const parsed = payload.safeParse(job.data);
    if (!parsed.success) {
      log.error({ jobId: job.id }, 'route job with an invalid payload, dropping');
      continue;
    }
    const { cmrId, trigger } = parsed.data;
    try {
      const res = await runRouteCheck(cmrId, { trigger });
      log.debug({ cmrId, trigger, changed: res.changed }, 'route job done');
    } catch (err) {
      log.warn({ cmrId, trigger, err: summarizeError(err) }, 'route check failed, the clerk can re-run it');
    }
  }
}
