'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';

// The typed word is part of the fixed reset contract (plan 03-10, documented by plan 03-13).
const CONFIRM_WORD = 'RESET';

type Summary = { seeded: string[]; missing: string[]; orders: number };
type Failure = 'running' | 'forbidden' | string;

const DELETED = ['records', 'files', 'webhooks', 'people', 'jobs'] as const;
const KEPT = ['orders', 'links', 'access', 'caches'] as const;

/** Admin-only demo reset (D-16): lists what goes and what stays, then needs the typed word RESET. */
export function DemoResetPanel() {
  const t = useTranslations('admin.demo');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (typed !== CONFIRM_WORD || busy) return;
    setBusy(true);
    setFailure(null);
    setSummary(null);
    try {
      const res = await fetch('/api/internal/office/demo-reset', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: typed }),
      });
      if (res.ok) {
        setSummary((await res.json()) as Summary);
        setTyped('');
        return;
      }
      const code = ((await res.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code ?? `HTTP_${res.status}`;
      setFailure(res.status === 409 ? 'running' : res.status === 403 ? 'forbidden' : code);
    } catch {
      setFailure('NETWORK');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section data-testid="demo-reset" className="max-w-2xl">
      <h1 className="mb-2 text-2xl font-semibold">{t('heading')}</h1>
      <p className="mb-6 text-base font-semibold">{t('intro')}</p>

      <div className="mb-6 grid gap-6 sm:grid-cols-2">
        <div>
          <h2 className="mb-2 text-lg font-semibold">{t('deletedTitle')}</h2>
          <ul className="list-disc pl-6 text-base">
            {DELETED.map((k) => (
              <li key={k}>{t(`deleted.${k}`)}</li>
            ))}
          </ul>
        </div>
        <div>
          <h2 className="mb-2 text-lg font-semibold">{t('keptTitle')}</h2>
          <ul className="list-disc pl-6 text-base">
            {KEPT.map((k) => (
              <li key={k}>{t(`kept.${k}`)}</li>
            ))}
          </ul>
        </div>
      </div>
      <p className="mb-6 text-base">{t('refill')}</p>

      <form onSubmit={submit} className="mb-6 flex flex-col gap-3">
        <label htmlFor="demo-reset-confirm" className="text-base font-semibold">
          {t('confirmLabel')}
        </label>
        <input
          id="demo-reset-confirm"
          type="text"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-describedby="demo-reset-hint"
          className="min-h-12 w-full rounded-lg border-2 border-line bg-panel px-3 text-lg"
        />
        <p id="demo-reset-hint" className="text-base text-ink-muted">
          {t('confirmHint')}
        </p>
        <Button type="submit" block={false} disabled={typed !== CONFIRM_WORD || busy} className="self-start">
          {busy ? t('working') : t('button')}
        </Button>
      </form>

      {failure && (
        <p role="alert" data-testid="demo-reset-error" className="mb-6 rounded-lg bg-warn-bg p-4 text-base font-semibold text-warn">
          {failure === 'running'
            ? t('errorRunning')
            : failure === 'forbidden'
              ? t('errorForbidden')
              : t('error', { code: failure })}
        </p>
      )}

      {summary && (
        <div role="status" data-testid="demo-reset-summary" className="rounded-lg border-2 border-line bg-panel p-4 text-base">
          <h2 className="mb-2 text-lg font-semibold">{t('doneTitle')}</h2>
          <p data-testid="demo-reset-counts">
            {t('summary', { seeded: summary.seeded.length, missing: summary.missing.length, orders: summary.orders })}
          </p>
          {summary.seeded.length > 0 && <p>{t('seededList', { names: summary.seeded.join(', ') })}</p>}
          {summary.missing.length > 0 && <p>{t('missingList', { names: summary.missing.join(', ') })}</p>}
          <Link href="/inbox" className="mt-3 inline-flex min-h-12 items-center font-semibold underline">
            {t('openInbox')}
          </Link>
        </div>
      )}
    </section>
  );
}
