import { CircleCheck, CircleSlash, Clock, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { getFormatter, getTranslations } from 'next-intl/server';
import type { ArrivalState } from '@/lib/arrivals/logic';
import { requireOfficePage } from '@/lib/auth/dal';
import { listArrivals } from '@/lib/office/arrivals';
import { CreateArrivalForm } from './CreateArrivalForm';
import { RevokeArrivalButton } from './RevokeArrivalButton';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Icon plus text, never colour alone.
const STATE_STYLE: Record<ArrivalState, { Icon: LucideIcon; cls: string }> = {
  active: { Icon: CircleCheck, cls: 'text-ok' },
  revoked: { Icon: CircleSlash, cls: 'text-bad' },
  expired: { Icon: Clock, cls: 'text-warn' },
};

export default async function ArrivalsPage() {
  await requireOfficePage('clerk');
  const t = await getTranslations('arrivals');
  const format = await getFormatter();
  const arrivals = await listArrivals();

  return (
    <>
      <h1 className="mb-2 text-2xl font-semibold">{t('heading')}</h1>
      <p className="mb-6 max-w-prose">{t('intro')}</p>
      <CreateArrivalForm />
      {arrivals.length === 0 ? (
        <p className="rounded-lg bg-panel p-8 text-xl font-semibold">{t('empty')}</p>
      ) : (
        <table className="w-full border-collapse text-left text-base">
          <thead>
            <tr className="border-b-2 border-ink">
              <th scope="col" className="py-2 pr-4">
                {t('table.order')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.place')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.created')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.state')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.pictures')}
              </th>
              <th scope="col" className="py-2">
                {t('table.actions')}
              </th>
            </tr>
          </thead>
          <tbody>
            {arrivals.map((a) => {
              const { Icon, cls } = STATE_STYLE[a.state];
              return (
                <tr key={a.token} data-testid="arrival-row" data-state={a.state} className="border-b border-line-soft align-top">
                  <th scope="row" className="py-3 pr-4 font-semibold break-words">
                    {a.dsvOrderId}
                  </th>
                  <td className="py-3 pr-4 break-words">
                    <span className="font-semibold">{a.terminal}</span>
                    <br />
                    <span className="text-ink-muted">{a.gate ? t('gateShort', { gate: a.gate }) : t('noGate')}</span>
                  </td>
                  <td className="py-3 pr-4">{format.dateTime(a.createdAt, { dateStyle: 'medium', timeStyle: 'short' })}</td>
                  <td className="py-3 pr-4">
                    <span className={`inline-flex items-center gap-1 font-semibold ${cls}`}>
                      <Icon aria-hidden="true" size={20} />
                      {t(`state.${a.state}`)}
                    </span>
                  </td>
                  <td className="py-3 pr-4">{a.captureCount}</td>
                  <td className="py-3">
                    <div className="flex flex-wrap items-start gap-2">
                      {a.state === 'active' && (
                        <Link
                          href={`/arrivals/${a.token}/print`}
                          aria-label={t('openSheetFor', { order: a.dsvOrderId })}
                          className="inline-flex min-h-12 items-center rounded-lg border-2 border-ink px-4 font-semibold"
                        >
                          {t('openSheet')}
                        </Link>
                      )}
                      {a.state !== 'revoked' && <RevokeArrivalButton token={a.token} order={a.dsvOrderId} />}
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
