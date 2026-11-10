import type { ZodType } from 'zod';
import { ApiError, errorResponse } from '@/lib/api/errors';
import { assertSameOrigin } from '@/lib/auth/csrf';
import { requireApiKey, type ApiKeyIdentity } from '@/lib/api/v1/auth';
import { requireOfficeUser } from '@/lib/auth/guard';
import type { SessionUser } from '@/lib/auth/session';
import { env } from '@/lib/env';
import { log } from '@/lib/log';

type RouteContext = { params?: Promise<Record<string, string>> };

export type AuthMode = 'none' | 'office' | 'office:admin' | 'api';

export type RouteOptions<P, Q, B, A extends AuthMode = 'none'> = {
  params?: ZodType<P>;
  query?: ZodType<Q>;
  /** JSON body schema. Multipart routes omit it and parse the form themselves. */
  body?: ZodType<B>;
  /**
   * 'none' = public (field routes use their own tokens); 'office' = valid back-office session
   * (clerk or admin); 'office:admin' = admin only (the session user is passed to the handler);
   * 'api' = Bearer API key from the Authorization header (the key {id, name} is passed to the handler).
   */
  auth?: A;
  /** For POST/PUT/PATCH/DELETE: require the Origin header to equal the APP_BASE_URL origin. */
  csrf?: boolean;
};

export type HandlerArgs<P, Q, B, A extends AuthMode = 'none'> = {
  request: Request;
  params: P;
  query: Q;
  body: B;
  /** Set when `auth` is 'office' or 'office:admin'. */
  user: A extends 'office' | 'office:admin' ? SessionUser : undefined;
  /** Set when `auth` is 'api'. */
  apiKey: A extends 'api' ? ApiKeyIdentity : undefined;
};

/**
 * Wrap a route handler: CSRF and session checks, zod-parse params, query and JSON body (400
 * VALIDATION_ERROR), turn ApiError into the standard error shape and log the outcome.
 */
export function defineRoute<P = Record<string, string>, Q = undefined, B = undefined, A extends AuthMode = 'none'>(
  options: RouteOptions<P, Q, B, A>,
  handler: (args: HandlerArgs<P, Q, B, A>) => Promise<Response>,
) {
  return async (request: Request, ctx: RouteContext = {}): Promise<Response> => {
    const started = Date.now();
    try {
      // The API mode has no ambient credential (no cookie is read), so there is nothing to forge: no Origin check.
      if (options.csrf && options.auth !== 'api') assertSameOrigin(request, env.APP_BASE_URL);
      let user: SessionUser | undefined;
      let apiKey: ApiKeyIdentity | undefined;
      if (options.auth === 'office') user = await requireOfficeUser(request, 'clerk');
      else if (options.auth === 'office:admin') user = await requireOfficeUser(request, 'admin');
      else if (options.auth === 'api') apiKey = await requireApiKey(request);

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
      const res = await handler({
        request,
        params,
        query,
        body,
        user: user as HandlerArgs<P, Q, B, A>['user'],
        apiKey: apiKey as HandlerArgs<P, Q, B, A>['apiKey'],
      });
      log.debug({ path: new URL(request.url).pathname, status: res.status, ms: Date.now() - started }, 'route');
      return res;
    } catch (err) {
      const res = errorResponse(err);
      log.info({ path: new URL(request.url).pathname, status: res.status, ms: Date.now() - started }, 'route error');
      return res;
    }
  };
}
