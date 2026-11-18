'use client';

import { Inbox, QrCode, RotateCcw, Truck, Webhook, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { LogoutButton } from '@/components/office/LogoutButton';

type Item = {
  href: string;
  labelKey: 'records' | 'arrivals' | 'captureLinks' | 'integrations' | 'demoReset';
  Icon: LucideIcon;
  adminOnly?: boolean;
  /** Shown only while ALLOW_DEMO_RESET=true (the layout passes the flag). */
  requiresDemoReset?: boolean;
};

const ITEMS: Item[] = [
  { href: '/inbox', labelKey: 'records', Icon: Inbox },
  { href: '/arrivals', labelKey: 'arrivals', Icon: Truck },
  { href: '/capture-links', labelKey: 'captureLinks', Icon: QrCode },
  { href: '/admin/integrations', labelKey: 'integrations', Icon: Webhook, adminOnly: true },
  { href: '/admin/demo', labelKey: 'demoReset', Icon: RotateCcw, adminOnly: true, requiresDemoReset: true },
];

/** Office sidebar (UI-SPEC O2): app name, nav, signed-in user and Log out at the bottom. */
export function Sidebar({
  username,
  role,
  demoResetEnabled = false,
}: {
  username: string;
  role: 'clerk' | 'admin';
  demoResetEnabled?: boolean;
}) {
  const t = useTranslations();
  const pathname = usePathname();
  // A record page belongs to the Records section.
  const isCurrent = (href: string) =>
    pathname === href || pathname.startsWith(`${href}/`) || (href === '/inbox' && pathname.startsWith('/cmr/'));
  return (
    <aside className="flex w-60 shrink-0 flex-col justify-between border-r border-line-soft bg-panel p-4 print:hidden">
      <div>
        <p className="mb-6 text-2xl font-semibold">{t('common.appName')}</p>
        <nav aria-label={t('office.nav.label')} className="flex flex-col gap-1">
          {ITEMS.filter((item) => (!item.adminOnly || role === 'admin') && (!item.requiresDemoReset || demoResetEnabled)).map(({ href, labelKey, Icon }) => {
            const current = isCurrent(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={current ? 'page' : undefined}
                className={`flex min-h-10 items-center gap-2 border-l-4 px-3 text-base ${
                  current ? 'border-accent bg-surface font-semibold' : 'border-transparent hover:bg-surface'
                }`}
              >
                <Icon aria-hidden="true" size={20} />
                {t(`office.nav.${labelKey}`)}
              </Link>
            );
          })}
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
