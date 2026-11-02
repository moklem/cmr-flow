import { Inbox } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { LogoutButton } from '@/components/office/LogoutButton';

/** Office sidebar (UI-SPEC O2): app name, nav, signed-in user and Log out at the bottom. */
export function Sidebar({ username }: { username: string }) {
  const t = useTranslations();
  return (
    <aside className="flex w-60 shrink-0 flex-col justify-between border-r border-line-soft bg-panel p-4">
      <div>
        <p className="mb-6 text-2xl font-semibold">{t('common.appName')}</p>
        <nav aria-label={t('office.nav.label')}>
          <Link
            href="/inbox"
            aria-current="page"
            className="flex min-h-10 items-center gap-2 border-l-4 border-accent bg-surface px-3 text-base font-semibold"
          >
            <Inbox aria-hidden="true" size={20} />
            {t('office.nav.records')}
          </Link>
        </nav>
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-base text-ink-muted break-words" data-testid="signed-in-as">
          {t('office.nav.signedInAs', { name: username })}
        </p>
        <LogoutButton />
      </div>
    </aside>
  );
}
