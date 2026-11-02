import { useFormatter, useTranslations } from 'next-intl';
import type { HistoryEntry } from '@/lib/cmr/history';

/** Server-rendered, read-only event list: time, event type, role, and name or "Name removed". */
export function History({ entries }: { entries: HistoryEntry[] }) {
  const t = useTranslations('verify');
  const format = useFormatter();

  return (
    <ol className="mt-4 flex flex-col gap-4">
      {entries.map((e) => (
        <li key={e.seq} className="rounded-lg border-2 border-line-soft p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <p className="text-lg font-semibold">
              {t.has(`eventTypes.${e.type}`) ? t(`eventTypes.${e.type}`) : e.type}
            </p>
            <time dateTime={e.at.toISOString()} className="text-base text-ink-muted">
              {format.dateTime(e.at, { dateStyle: 'medium', timeStyle: 'medium' })}
            </time>
          </div>
          <p className="mt-1 text-base">
            {t(`roles.${e.role}`)}
            {e.redacted ? ` · ${t('nameRemoved')}` : e.name ? ` · ${e.name}` : ''}
          </p>
          <p className="mt-1 font-mono text-base text-ink-muted">
            #{e.seq} · {e.shortHash}
          </p>
        </li>
      ))}
    </ol>
  );
}
