import { CircleCheck, CircleSlash, Clock, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { getFormatter, getTranslations } from 'next-intl/server';
import { requireOfficePage } from '@/lib/auth/dal';
import { listCaptureLinks, type CaptureLinkState } from '@/lib/office/capture-links';
import { CreateLinkForm } from './CreateLinkForm';
import { RevokeButton } from './RevokeButton';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Icon plus text, never colour alone.
const STATE_STYLE: Record<CaptureLinkState, { Icon: LucideIcon; cls: string }> = {
  active: { Icon: CircleCheck, cls: 'text-ok' },
  revoked: { Icon: CircleSlash, cls: 'text-bad' },
  expired: { Icon: Clock, cls: 'text-warn' },
};

export default async function CaptureLinksPage() {
  const user = await requireOfficePage('clerk');
  const isAdmin = user.role === 'admin';
  const t = await getTranslations('captureLinks');
  const format = await getFormatter();
  const links = await listCaptureLinks();

  return (
    <>
      <h1 className="mb-2 text-2xl font-semibold">{t('heading')}</h1>
      <p className="mb-6 max-w-prose">{t('intro')}</p>
      {isAdmin ? (
        <CreateLinkForm />
      ) : (
        <p className="mb-6 rounded-lg bg-info-bg p-3 text-base font-semibold text-info" data-testid="admin-only-hint">
          {t('adminOnly')}
        </p>
      )}
      {links.length === 0 ? (
        <p className="rounded-lg bg-panel p-8 text-xl font-semibold">{t('empty')}</p>
      ) : (
        <table className="w-full border-collapse text-left text-base">
          <thead>
            <tr className="border-b-2 border-ink">
              <th scope="col" className="py-2 pr-4">
                {t('table.label')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.created')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.state')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.captures')}
              </th>
              <th scope="col" className="py-2">
                {t('table.actions')}
              </th>
            </tr>
          </thead>
          <tbody>
            {links.map((l) => {
              const { Icon, cls } = STATE_STYLE[l.state];
              return (
                <tr
                  key={l.token}
                  data-testid="capture-link-row"
                  data-state={l.state}
                  className="border-b border-line-soft align-top"
                >
                  <th scope="row" className="py-3 pr-4 font-semibold break-words">
                    {l.label}
                  </th>
                  <td className="py-3 pr-4">{format.dateTime(l.createdAt, { dateStyle: 'medium' })}</td>
                  <td className="py-3 pr-4">
                    <span className={`inline-flex items-center gap-1 font-semibold ${cls}`}>
                      <Icon aria-hidden="true" size={20} />
                      {t(`state.${l.state}`)}
                    </span>
                  </td>
                  <td className="py-3 pr-4">{l.captureCount}</td>
                  <td className="py-3">
                    <div className="flex flex-wrap items-start gap-2">
                      <Link
                        href={`/capture-links/${l.token}/print`}
                        aria-label={t('openSheetFor', { label: l.label })}
                        className="inline-flex min-h-12 items-center rounded-lg border-2 border-ink px-4 font-semibold"
                      >
                        {t('openSheet')}
                      </Link>
                      {isAdmin && l.state !== 'revoked' && <RevokeButton token={l.token} label={l.label} />}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}
