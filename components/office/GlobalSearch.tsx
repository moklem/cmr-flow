'use client';

import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { StatusChip, type ReviewStatusName } from '@/components/office/StatusChip';
import { SEARCH_MIN_CHARS, type SearchHit } from '@/lib/office/search-shared';

type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; hits: SearchHit[]; hasMore: boolean }
  | { kind: 'error' };

/**
 * Search box at the top of every office page. It searches ALL records (every status, every tab),
 * not just the list that is open: type to see the best matches, Enter for the full list of
 * matches in Records (status "All").
 */
export function GlobalSearch() {
  const t = useTranslations('office.search');
  const router = useRouter();
  const listId = useId();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [state, setState] = useState<State>({ kind: 'idle' });
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const term = q.trim();
  const searchable = term.length >= SEARCH_MIN_CHARS;

  // Debounced fetch; a newer keystroke cancels the older request.
  useEffect(() => {
    if (!searchable) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setState({ kind: 'loading' });
      try {
        const res = await fetch(`/api/internal/office/search?q=${encodeURIComponent(term)}`, {
          signal: ctrl.signal,
          cache: 'no-store',
        });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { hits: SearchHit[]; hasMore: boolean };
        setState({ kind: 'done', hits: data.hits, hasMore: data.hasMore });
        setActive(-1);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') setState({ kind: 'error' });
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [term, searchable]);

  // Close on outside click; "/" focuses the box from anywhere outside a field.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const hits = state.kind === 'done' ? state.hits : [];
  const allUrl = `/inbox?status=ALL&q=${encodeURIComponent(term)}`;

  function go(url: string) {
    setOpen(false);
    router.push(url);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, hits.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, -1));
    } else if (e.key === 'Escape') {
      setOpen(false);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!term) return;
      if (active >= 0 && hits[active]) go(`/cmr/${hits[active].id}`);
      else go(allUrl);
    }
  }

  const showPanel = open && term.length > 0;

  return (
    <div ref={wrapRef} className="relative mb-6 print:hidden">
      <form
        role="search"
        aria-label={t('label')}
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        <div className="flex min-h-12 items-center gap-2 rounded-lg border-2 border-line bg-surface px-3 focus-within:border-ink">
          <Search aria-hidden="true" size={20} className="shrink-0 text-ink-muted" />
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-expanded={showPanel}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
            aria-label={t('label')}
            data-testid="global-search"
            className="min-h-10 w-full bg-transparent text-base outline-none"
            placeholder={t('placeholder')}
            value={q}
            maxLength={100}
            autoComplete="off"
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
              if (e.target.value.trim().length < SEARCH_MIN_CHARS) setState({ kind: 'idle' });
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKeyDown}
          />
        </div>
      </form>

      {showPanel && (
        <div
          id={listId}
          role="listbox"
          aria-label={t('results')}
          data-testid="global-search-panel"
          className="absolute top-full right-0 left-0 z-40 mt-1 overflow-hidden rounded-lg border-2 border-ink bg-surface shadow-lg"
        >
          {!searchable ? (
            <p className="px-4 py-3 text-base text-ink-muted">{t('minChars', { n: SEARCH_MIN_CHARS })}</p>
          ) : state.kind === 'error' ? (
            <p role="alert" className="px-4 py-3 text-base font-semibold text-bad">
              {t('error')}
            </p>
          ) : state.kind !== 'done' ? (
            <p className="px-4 py-3 text-base text-ink-muted" aria-live="polite">
              {t('loading')}
            </p>
          ) : hits.length === 0 ? (
            <p className="px-4 py-3 text-base" aria-live="polite" data-testid="global-search-empty">
              {t('none', { q: term })}
            </p>
          ) : (
            <>
              <ul>
                {hits.map((h, i) => (
                  <li key={h.id} role="presentation">
                    <a
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={i === active}
                      href={`/cmr/${h.id}`}
                      data-testid="global-search-hit"
                      onClick={(e) => {
                        e.preventDefault();
                        go(`/cmr/${h.id}`);
                      }}
                      onMouseEnter={() => setActive(i)}
                      className={`flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 border-t border-line-soft px-4 py-2 text-base first:border-t-0 ${
                        i === active ? 'bg-panel' : ''
                      }`}
                    >
                      <span className="font-mono font-semibold">{h.publicId}</span>
                      <span className="font-mono text-ink-muted">{h.orderRef ?? ''}</span>
                      <span className="min-w-0 flex-1 truncate">
                        {[h.consigneeName, h.deliveryCity].filter(Boolean).join(', ')}
                      </span>
                      <StatusChip status={h.reviewStatus as ReviewStatusName} />
                    </a>
                  </li>
                ))}
              </ul>
              <a
                href={allUrl}
                data-testid="global-search-all"
                onClick={(e) => {
                  e.preventDefault();
                  go(allUrl);
                }}
                className="flex min-h-12 items-center border-t-2 border-line-soft bg-panel px-4 text-base font-semibold underline"
              >
                {state.hasMore ? t('showAllMore') : t('showAll')}
              </a>
            </>
          )}
        </div>
      )}
    </div>
  );
}
