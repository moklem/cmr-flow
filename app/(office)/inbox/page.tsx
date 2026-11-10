import { OctagonAlert } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { AutoRefresh } from '@/components/office/AutoRefresh';
import { InboxFilters } from '@/components/office/InboxFilters';
import { InboxTable } from '@/components/office/InboxTable';
import { KpiStrip } from '@/components/office/KpiStrip';
import { requireOfficePage } from '@/lib/auth/dal';
import { log } from '@/lib/log';
import { loadKpis, type Kpis } from '@/lib/office/kpi';
import { DEFAULT_TAKE, hasActiveFilters, MAX_TAKE, parseInboxFilters, queryInbox } from '@/lib/office/inbox-query';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOfficePage('clerk');
  const t = await getTranslations('office.inbox');
  const filters = parseInboxFilters(await searchParams);
  const active = hasActiveFilters(filters);

  let result: Awaited<ReturnType<typeof queryInbox>> | null = null;
  try {
    result = await queryInbox(filters);
  } catch (err) {
    log.error({ err }, 'inbox query failed');
  }

  // A KPI failure hides the strip; it never breaks the inbox.
  let kpis: Kpis | null = null;
  try {
    kpis = await loadKpis();
  } catch (err) {
    log.error({ err }, 'kpi query failed');
  }

  const values = {
    status: filters.status,
    flag: filters.flag,
    origin: filters.origin,
    moment: filters.moment,
    from: filters.from,
    to: filters.to,
    q: filters.q,
  };

  // "Load more": same filters with a bigger take, kept in the URL.
  const more = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) if (v && !(k === 'status' && v === 'NEEDS_REVIEW')) more.set(k, v);
  more.set('take', String(Math.min(filters.take + DEFAULT_TAKE, MAX_TAKE)));

  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold">{t('heading')}</h1>
      <AutoRefresh />
      {kpis && <KpiStrip kpis={kpis} />}
      <InboxFilters key={values.q ?? ""} values={values} active={active} />
      {result === null ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg bg-bad-bg p-4 font-semibold text-bad">
          <OctagonAlert aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
          <span>{t('error')}</span>
        </div>
      ) : result.rows.length === 0 ? (
        <div className="rounded-lg bg-panel p-8" data-testid="inbox-empty">
          <p className="text-2xl font-semibold">{active ? t('emptySearch') : t('emptyHeading')}</p>
          {!active && <p className="mt-2 max-w-prose">{t('emptyBody')}</p>}
        </div>
      ) : (
        <>
          <InboxTable rows={result.rows} />
          {result.hasMore && filters.take < MAX_TAKE && (
            <div className="mt-6">
              <Link
                href={`/inbox?${more.toString()}`}
                className="inline-flex min-h-10 items-center rounded-lg border-2 border-ink px-4 text-base font-semibold"
              >
                {t('loadMore')}
              </Link>
            </div>
          )}
        </>
      )}
    </>
  );
}
