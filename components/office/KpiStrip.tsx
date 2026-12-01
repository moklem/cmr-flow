import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { FlagChip } from '@/components/office/FlagChip';
import type { Kpis } from '@/lib/office/kpi';

const link =
  'inline-flex min-h-12 items-center gap-2 rounded-lg px-1 text-base font-semibold hover:bg-panel';

/** KPI header of the inbox (FR-O-06). Server component, so one refresh updates it with the table. */
export async function KpiStrip({ kpis }: { kpis: Kpis }) {
  const t = await getTranslations('kpi');
  const block = 'rounded-lg bg-panel p-4';
  const label = 'text-base font-semibold';
  const value = 'mt-1 text-2xl font-semibold tabular-nums';

  return (
    <section aria-label={t('sectionLabel')} className="mb-6 grid gap-4 md:grid-cols-2 lg:grid-cols-4" data-testid="kpi-strip">
      <div className={block}>
        <p className={label}>{t('recordsToday')}</p>
        <p className={value} data-testid="kpi-records-today">
          {kpis.recordsToday}
        </p>
      </div>
      <div className={block}>
        <p className={label}>{t('autoApprovedToday')}</p>
        <p className={value} data-testid="kpi-auto-approved">
          {kpis.autoApprovedToday}
        </p>
        <p className="mt-1 text-base text-ink-muted">{t('autoApprovedHint', { total: kpis.approvedToday })}</p>
      </div>
      <div className={block}>
        <p className={label}>{t('median')}</p>
        <p className={kpis.medianMinutes === null ? 'mt-1 text-base' : value} data-testid="kpi-median">
          {kpis.medianMinutes === null
            ? t('medianNone')
            : t('minutes', { n: Math.round(kpis.medianMinutes * 10) / 10 })}
        </p>
      </div>
      <div className={block} data-testid="kpi-open">
        <p className={label}>{t('openReviews')}</p>
        <p className={value}>{kpis.openTotal}</p>
        <ul className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          {kpis.openByFlag.map((f) => (
            <li key={f.code}>
              <Link
                href={`/inbox?flag=${encodeURIComponent(f.code)}`}
                className={link}
                data-testid="kpi-flag-chip"
                title={t('openByFlag', { count: f.count })}
              >
                <FlagChip code={f.code} />
                <span className="tabular-nums">{f.count}</span>
              </Link>
            </li>
          ))}
          {kpis.noFlag > 0 && (
            <li>
              <Link href="/inbox" className={link} data-testid="kpi-noflag-chip">
                <span>{t('noFlag')}</span>
                <span className="tabular-nums">{kpis.noFlag}</span>
              </Link>
            </li>
          )}
        </ul>
      </div>
    </section>
  );
}
