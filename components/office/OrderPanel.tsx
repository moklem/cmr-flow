'use client';

import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Chip, type Tone } from '@/components/ui/Chip';

export type MatchStatusName = 'MATCHED' | 'SUGGESTED' | 'UNMATCHED';

export type LinkedOrder = { id: string; dsvOrderId: string; consigneeName: string | null; deliveryCity: string | null };
export type Candidate = { orderId: string; dsvOrderId: string; score: number };

type SearchHit = {
  id: string;
  dsvOrderId: string;
  consigneeName: string | null;
  deliveryCity: string | null;
  plannedPickupDate: string;
  score: number;
};

type Props = {
  cmrId: string;
  matchStatus: MatchStatusName;
  matchScore: number | null;
  linked: LinkedOrder | null;
  candidates: Candidate[];
  /** The record is still being read: linking is not possible yet. */
  disabled: boolean;
};

const TONE: Record<MatchStatusName, Tone> = { MATCHED: 'ok', SUGGESTED: 'warn', UNMATCHED: 'bad' };
const BUTTON =
  'min-h-10 rounded-lg border-2 border-ink bg-surface px-4 text-base font-semibold disabled:opacity-60';

/**
 * Order match panel (UI-SPEC O3): status chip, suggested orders with Accept suggestion, and a
 * search to link any order by hand. A link is an audited `matched` event and re-evaluates the flags
 * on the server; it never approves the record by itself.
 */
export function OrderPanel({ cmrId, matchStatus, matchScore, linked, candidates, disabled }: Props) {
  const t = useTranslations('office.order');
  const format = useFormatter();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [linking, setLinking] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/internal/office/orders?q=${encodeURIComponent(q)}`);
      if (!res.ok) throw new Error(String(res.status));
      setHits((await res.json()) as SearchHit[]);
    } catch {
      setHits(null);
      setMessage({ kind: 'error', text: t('searchFailed') });
    } finally {
      setSearching(false);
    }
  }

  async function link(orderId: string, ref: string) {
    setLinking(orderId);
    setMessage(null);
    try {
      const res = await fetch(`/api/internal/office/cmrs/${encodeURIComponent(cmrId)}/order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId }),
      });
      if (!res.ok) {
        setMessage({ kind: 'error', text: res.status === 409 ? t('notReviewable') : t('failed') });
        return;
      }
      setMessage({ kind: 'ok', text: t('linkedToast', { ref }) });
      setHits(null);
      router.refresh();
    } catch {
      setMessage({ kind: 'error', text: t('failed') });
    } finally {
      setLinking(null);
    }
  }

  const pct = (n: number) => Math.round(n * 100);

  return (
    <section aria-labelledby="order-h" className="mb-8 rounded-lg bg-panel p-4" data-testid="order-panel">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 id="order-h" className="text-2xl font-semibold">
          {t('heading')}
        </h2>
        <Chip tone={TONE[matchStatus]}>{t(`status.${matchStatus}`)}</Chip>
        {matchScore !== null && matchStatus !== 'UNMATCHED' && (
          <span className="text-base text-ink-muted tabular-nums">{t('scoreLabel', { pct: pct(matchScore) })}</span>
        )}
      </div>

      {linked && (
        <p className="mb-3 text-base" data-testid="linked-order">
          <span className="font-semibold">{t('linked', { ref: linked.dsvOrderId })}</span>
          {(linked.consigneeName || linked.deliveryCity) && (
            <span className="block text-ink-muted">
              {t('linkedDetail', { consignee: linked.consigneeName ?? '-', city: linked.deliveryCity ?? '-' })}
            </span>
          )}
        </p>
      )}

      {matchStatus !== 'MATCHED' && candidates.length > 0 && (
        <div className="mb-4">
          <h3 className="mb-2 text-base font-semibold">{t('candidates')}</h3>
          <ul className="flex flex-col gap-2">
            {candidates.map((c) => (
              <li key={c.orderId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface p-2">
                <span className="text-base">
                  <span className="font-mono">{c.dsvOrderId}</span>{' '}
                  <span className="text-ink-muted tabular-nums">{t('candidateScore', { pct: pct(c.score) })}</span>
                </span>
                <button
                  type="button"
                  className={BUTTON}
                  disabled={disabled || linking !== null}
                  aria-label={t('acceptAria', { ref: c.dsvOrderId })}
                  onClick={() => void link(c.orderId, c.dsvOrderId)}
                >
                  {linking === c.orderId ? t('accepting') : t('accept')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <form onSubmit={search} role="search" aria-label={t('searchHeading')}>
        <h3 className="mb-2 text-base font-semibold">{t('searchHeading')}</h3>
        <label htmlFor="order-search" className="block text-base">
          {t('searchLabel')}
        </label>
        <div className="mt-1 flex gap-2">
          <input
            id="order-search"
            type="search"
            value={query}
            maxLength={100}
            onChange={(e) => setQuery(e.target.value)}
            className="min-h-10 w-full max-w-md rounded-lg border-2 border-line bg-surface px-3 text-base focus:outline-3 focus:outline-offset-2 focus:outline-accent"
          />
          <button type="submit" className={BUTTON} disabled={searching || query.trim() === ''}>
            {searching ? t('searching') : t('searchButton')}
          </button>
        </div>
      </form>

      {hits !== null && (
        <div className="mt-3" aria-live="polite">
          {hits.length === 0 ? (
            <p className="text-base">{t('noResults')}</p>
          ) : (
            <ul className="flex flex-col gap-2" data-testid="order-results">
              {hits.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface p-2">
                  <span className="text-base">
                    <span className="font-mono">{h.dsvOrderId}</span>
                    <span className="block text-ink-muted">
                      {[h.consigneeName, h.deliveryCity].filter(Boolean).join(', ')}
                      {' / '}
                      {t('pickup', { date: format.dateTime(new Date(h.plannedPickupDate), { dateStyle: 'medium' }) })}
                    </span>
                  </span>
                  {linked?.id === h.id ? (
                    <span className="text-base font-semibold text-ok">{t('alreadyLinked')}</span>
                  ) : (
                    <button
                      type="button"
                      className={BUTTON}
                      disabled={disabled || linking !== null}
                      aria-label={t('linkAria', { ref: h.dsvOrderId })}
                      onClick={() => void link(h.id, h.dsvOrderId)}
                    >
                      {linking === h.id ? t('accepting') : t('link')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div aria-live="polite" role="status" className="mt-3 min-h-6">
        {message && (
          <p
            className={`text-base font-semibold ${message.kind === 'ok' ? 'text-ok' : 'text-bad'}`}
            data-testid="order-message"
          >
            {message.text}
          </p>
        )}
      </div>
    </section>
  );
}
