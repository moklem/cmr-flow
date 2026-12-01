import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { FlagChip } from '@/components/office/FlagChip';
import { RouteChip } from '@/components/office/RouteChip';
import { Chip } from '@/components/ui/Chip';
import { StatusChip, type ReviewStatusName } from '@/components/office/StatusChip';
import type { InboxRow } from '@/lib/office/inbox-query';

const MAX_CHIPS = 3;

/** Real table: scoped headers, aria-sort on Created, receipt cell is a real link (UI-SPEC O2). */
export function InboxTable({ rows }: { rows: InboxRow[] }) {
  const t = useTranslations('office.inbox');
  const tr = useTranslations('route');
  const to = useTranslations('office.origin');
  const tm = useTranslations('office.moment');
  const format = useFormatter();
  const none = t('none');

  const th = 'sticky top-0 bg-panel px-3 py-2 text-left text-base font-semibold whitespace-nowrap';
  const td = 'border-t border-line-soft px-3 py-2 align-middle text-base';

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse" aria-label={t('tableLabel')}>
        <thead>
          <tr>
            <th scope="col" className={th}>{t('col.receipt')}</th>
            <th scope="col" className={th}>{t('col.origin')}</th>
            <th scope="col" className={th}>{t('col.moment')}</th>
            <th scope="col" className={th}>{t('col.order')}</th>
            <th scope="col" className={th}>{t('col.consignee')}</th>
            <th scope="col" className={th}>{t('col.city')}</th>
            <th scope="col" aria-sort="descending" className={th}>{t('col.created')}</th>
            <th scope="col" className={th}>{t('col.status')}</th>
            <th scope="col" className={th}>{t('col.flags')}</th>
            <th scope="col" className={th}>{tr('chip.column')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="hover:bg-panel" data-testid="inbox-row">
              <td className={td}>
                <Link href={`/cmr/${r.id}`} className="font-mono font-semibold underline">
                  {r.publicId}
                </Link>
              </td>
              <td className={td}>{to(r.origin)}</td>
              <td className={td}>{r.captureMoment ? tm(r.captureMoment) : none}</td>
              <td className={`${td} font-mono`}>{r.orderRef ?? none}</td>
              <td className={td}>{r.consigneeName ?? none}</td>
              <td className={td}>{r.deliveryCity ?? none}</td>
              <td className={`${td} whitespace-nowrap tabular-nums`}>
                <time dateTime={r.createdAt.toISOString()}>
                  {format.dateTime(r.createdAt, { dateStyle: 'medium', timeStyle: 'short' })}
                </time>
              </td>
              <td className={td}>
                <div className="flex flex-wrap items-center gap-1">
                  <StatusChip status={r.reviewStatus as ReviewStatusName} />
                  {r.reviewStatus === 'APPROVED' && r.decidedBy === 'system' && (
                    <span data-testid="auto-approved-chip">
                      <Chip tone="info">
                        {r.matchScore === null
                          ? t('autoApproved')
                          : t('autoApprovedScore', { score: Math.round(r.matchScore * 100) })}
                      </Chip>
                    </span>
                  )}
                  {r.noFlags && (
                    <span data-testid="no-flags-hint">
                      <Chip tone="info">{t('noFlagsHint')}</Chip>
                    </span>
                  )}
                </div>
              </td>
              <td className={td}>
                <div className="flex flex-wrap items-center gap-1">
                  {r.flagCodes.slice(0, MAX_CHIPS).map((code) => (
                    <FlagChip key={code} code={code} />
                  ))}
                  {r.flagCodes.length > MAX_CHIPS && (
                    <span className="text-base font-semibold">{t('moreFlags', { n: r.flagCodes.length - MAX_CHIPS })}</span>
                  )}
                </div>
              </td>
              <td className={td}>
                <span data-testid="route-chip">
                  <RouteChip verdict={r.routeVerdict} />
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
