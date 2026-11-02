'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FLAG_SEVERITY } from '@/lib/validation/types';

const STATUSES = ['NEEDS_REVIEW', 'APPROVED', 'REJECTED', 'ALL'] as const;
const ORIGINS = ['PAPER', 'DIGITAL'] as const;
const MOMENTS = ['DELIVERY_POD', 'PICKUP', 'TERMINAL_ARRIVAL'] as const;
const FLAGS = Object.keys(FLAG_SEVERITY);

export type FilterValues = {
  status: string;
  flag?: string;
  origin?: string;
  moment?: string;
  from?: string;
  to?: string;
  q?: string;
};

const CONTROL = 'min-h-10 rounded-lg border-2 border-line bg-surface px-2 text-base';

/** Toolbar (UI-SPEC O2; the page keys it by the search text so the box resets with the URL). Every change rewrites the URL search params; the server page re-queries. */
export function InboxFilters({ values, active }: { values: FilterValues; active: boolean }) {
  const t = useTranslations('office.inbox');
  const tf = useTranslations('flags');
  const to = useTranslations('office.origin');
  const tm = useTranslations('office.moment');
  const router = useRouter();
  const [q, setQ] = useState(values.q ?? '');

  function go(patch: Partial<FilterValues>) {
    const next: FilterValues = { ...values, ...patch };
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) {
      if (!v) continue;
      if (k === 'status' && v === 'NEEDS_REVIEW') continue;
      sp.set(k, v);
    }
    const qs = sp.toString();
    router.push(qs ? `/inbox?${qs}` : '/inbox');
  }

  return (
    <form
      role="search"
      aria-label={t('filtersLabel')}
      className="mb-6 flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        go({ q: q.trim() });
      }}
    >
      <div role="group" aria-label={t('statusLabel')} className="inline-flex w-fit overflow-hidden rounded-lg border-2 border-ink">
        {STATUSES.map((s) => {
          const on = values.status === s;
          return (
            <button
              key={s}
              type="button"
              aria-pressed={on}
              onClick={() => go({ status: s })}
              className={`min-h-10 border-r-2 border-ink px-4 text-base font-semibold last:border-r-0 ${
                on ? 'bg-ink text-surface' : 'bg-surface text-ink'
              }`}
            >
              {t(`status.${s}`)}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-base font-semibold">
          {t('flagFilter')}
          <select className={CONTROL} value={values.flag ?? ''} onChange={(e) => go({ flag: e.target.value })}>
            <option value="">{t('allFlags')}</option>
            {FLAGS.map((f) => (
              <option key={f} value={f}>
                {tf(`${f as keyof typeof FLAG_SEVERITY}.short`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-base font-semibold">
          {t('originFilter')}
          <select className={CONTROL} value={values.origin ?? ''} onChange={(e) => go({ origin: e.target.value })}>
            <option value="">{t('allOrigins')}</option>
            {ORIGINS.map((o) => (
              <option key={o} value={o}>
                {to(o)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-base font-semibold">
          {t('momentFilter')}
          <select className={CONTROL} value={values.moment ?? ''} onChange={(e) => go({ moment: e.target.value })}>
            <option value="">{t('allMoments')}</option>
            {MOMENTS.map((m) => (
              <option key={m} value={m}>
                {tm(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-base font-semibold">
          {t('from')}
          <input type="date" className={CONTROL} value={values.from ?? ''} onChange={(e) => go({ from: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1 text-base font-semibold">
          {t('to')}
          <input type="date" className={CONTROL} value={values.to ?? ''} onChange={(e) => go({ to: e.target.value })} />
        </label>
        <label className="flex min-w-64 flex-1 flex-col gap-1 text-base font-semibold">
          {t('searchLabel')}
          <input
            type="search"
            className={CONTROL}
            value={q}
            maxLength={100}
            placeholder={t('searchPlaceholder')}
            onChange={(e) => setQ(e.target.value)}
            onBlur={() => q.trim() !== (values.q ?? '') && go({ q: q.trim() })}
          />
        </label>
        {active && (
          <button
            type="button"
            onClick={() => router.push('/inbox')}
            className="min-h-10 px-2 text-base font-semibold underline"
          >
            {t('clear')}
          </button>
        )}
      </div>
    </form>
  );
}
