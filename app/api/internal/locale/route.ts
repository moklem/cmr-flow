import { cookies } from 'next/headers';
import { z } from 'zod';
import { defineRoute } from '@/lib/api/define-route';
import { LOCALE_COOKIE, LOCALES } from '@/i18n/locales';

export const runtime = 'nodejs';

const body = z.object({ locale: z.enum(LOCALES) });

/** Stores the chosen UI language in the cookie next-intl reads (no URL prefix). */
export const POST = defineRoute({ auth: 'none', body }, async ({ body: parsed }) => {
  (await cookies()).set(LOCALE_COOKIE, parsed.locale, {
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
  });
  return Response.json({ locale: parsed.locale }, { headers: { 'Cache-Control': 'no-store' } });
});
