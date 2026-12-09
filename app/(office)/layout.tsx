import { getTranslations } from 'next-intl/server';
import { GlobalSearch } from '@/components/office/GlobalSearch';
import { Sidebar } from '@/components/office/Sidebar';
import { getOfficeUser } from '@/lib/auth/dal';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

/**
 * Office shell. The sidebar appears only for a valid session, so the login page renders bare with
 * the same layout. This is presentation only: every office page and handler checks the session
 * itself (requireOfficePage / requireOfficeUser).
 */
export default async function OfficeLayout({ children }: { children: React.ReactNode }) {
  const user = await getOfficeUser();
  const t = await getTranslations('office');

  if (!user) {
    return <div className="min-h-dvh bg-panel text-ink">{children}</div>;
  }

  return (
    <div className="flex min-h-dvh bg-surface text-ink print:block print:min-h-0">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2 focus:font-semibold print:hidden"
      >
        {t('skipLink')}
      </a>
      <Sidebar username={user.username} role={user.role} demoResetEnabled={env.ALLOW_DEMO_RESET} />
      <main id="main" className="min-w-0 flex-1 px-8 py-8 text-base print:p-0">
        <div className="mx-auto max-w-[1280px] print:max-w-none">
          <GlobalSearch />
          {children}
        </div>
      </main>
    </div>
  );
}
