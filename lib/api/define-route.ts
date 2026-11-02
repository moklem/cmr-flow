import type { ZodType } from 'zod';
import { ApiError, errorResponse } from '@/lib/api/errors';
import { log } from '@/lib/log';

type RouteContext = { params?: Promise<Record<string, string>> };

export type RouteOptions<P, Q, B> = {
  params?: ZodType<P>;
  query?: ZodType<Q>;
  /** JSON body schema. Multipart routes omit it and parse the form themselves. */
  body?: ZodType<B>;
  /**
   * Only 'none' exists in this plan. 'office' | 'office:admin' and `csrf: true` arrive with the
   * back-office auth plan (01-09) without changing call sites.
   */
  auth?: 'none';
  csrf?: boolean;
};

export type HandlerArgs<P, Q, B> = { request: Request; params: P; query: Q; body: B };

/**
 * Wrap a route handler: zod-parse params, query and JSON body (400 VALIDATION_ERROR), turn
 * ApiError into the standard error shape and log the outcome.
 */
export function defineRoute<P = Record<string, string>, Q = undefined, B = undefined>(
  options: RouteOptions<P, Q, B>,
  handler: (args: HandlerArgs<P, Q, B>) => Promise<Response>,
) {
  return async (request: Request, ctx: RouteContext = {}): Promise<Response> => {
    const started = Date.now();
    try {
      const rawParams = ctx.params ? await ctx.params : {};
      const params = (options.params ? options.params.parse(rawParams) : rawParams) as P;
      const query = (
        options.query
          ? options.query.parse(Object.fromEntries(new URL(request.url).searchParams))
          : undefined
      ) as Q;
      let body: B = undefined as B;
      if (options.body) {
        let raw: unknown;
        try {
          raw = await request.json();
        } catch {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Request body must be valid JSON');
        }
        body = options.body.parse(raw);
      }
      const res = await handler({ request, params, query, body });
      log.debug({ path: new URL(request.url).pathname, status: res.status, ms: Date.now() - started }, 'route');
      return res;
    } catch (err) {
      const res = errorResponse(err);
      log.info({ path: new URL(request.url).pathname, status: res.status, ms: Date.now() - started }, 'route error');
      return res;
    }
  };
}
