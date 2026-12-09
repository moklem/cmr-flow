import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { FlagChip } from '@/components/office/FlagChip';
import type { Kpis } from '@/lib/office/kpi';
import { FLAG_SEVERITY, type FlagCode } from '@/lib/validation/types';

const link =
  'inline-flex min-h-10 items-center gap-1 rounded-lg px-1 text-sm font-semibold hover:bg-surface';

/** KPI header of the inbox (FR-O-06). Server component, so one refresh updates it with the table. */
export async function KpiStrip({ kpis }: { kpis: Kpis }) {
  const t = await getTranslations('kpi');
  const tf = await getTranslations('flags');
  const flagName = (code: string) => (code in FLAG_SEVERITY ? tf(`${code as FlagCode}.short`) : code);
  // One compact line: "label value" pairs side by side; it wraps only on a narrow window.
  const item = 'flex items-baseline gap-2';
  const label = 'text-base text-ink-muted';
  const value = 'text-lg font-semibold tabular-nums';

  return (
    <section
      aria-label={t('sectionLabel')}
      className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 rounded-lg bg-panel px-4 py-2"
      data-testid="kpi-strip"
    >
      <p className={item}>
        <span className={label}>{t('recordsToday')}</span>
        <span className={value} data-testid="kpi-records-today">
          {kpis.recordsToday}
        </span>
      </p>
      <p className={item} title={t('autoApprovedHint', { total: kpis.approvedToday })}>
        <span className={label}>{t('autoApprovedToday')}</span>
        <span className={value} data-testid="kpi-auto-approved">
          {kpis.autoApprovedToday}
        </span>
      </p>
      <p className={item}>
        <span className={label}>{t('median')}</span>
        <span className={kpis.medianMinutes === null ? 'text-base' : value} data-testid="kpi-median">
          {kpis.medianMinutes === null
            ? t('medianNone')
            : t('minutes', { n: Math.round(kpis.medianMinutes * 10) / 10 })}
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="kpi-open">
        <p className={item}>
          <span className={label}>{t('openReviews')}</span>
          <span className={value}>{kpis.openTotal}</span>
        </p>
        <ul className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {kpis.openByFlag.map((f) => (
            <li key={f.code}>
              <Link
                href={`/inbox?flag=${encodeURIComponent(f.code)}`}
                className={link}
                data-testid="kpi-flag-chip"
                title={`${flagName(f.code)}: ${t('openByFlag', { count: f.count })}`}
              >
                <FlagChip code={f.code} compact iconOnly />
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
