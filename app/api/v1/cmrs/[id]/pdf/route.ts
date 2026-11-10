import { ApiError } from '@/lib/api/errors';
import { defineRoute } from '@/lib/api/define-route';
import { cmrParamsSchema } from '@/lib/api/v1/spec/cmrs';

export const runtime = 'nodejs';

/** Planned (D-22): the PDF output arrives with Module A in Phase 3. */
export const GET = defineRoute({ auth: 'api', params: cmrParamsSchema }, async () => {
  throw new ApiError(501, 'NOT_IMPLEMENTED', 'PDF output arrives with Module A', {
    plannedPhase: 3,
  });
});
