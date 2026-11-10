'use client';

import { CircleCheck, OctagonAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';

const INPUT = 'min-h-12 w-full rounded-lg border-2 border-line bg-panel px-3 text-lg';

/** Admin only (the page decides; the route enforces office:admin and the Origin check). */
export function CreateLinkForm() {
  const t = useTranslations('captureLinks.create');
  const router = useRouter();
  const [label, setLabel] = useState('');
  const [orderHint, setOrderHint] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ label: string; url: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setCreated(null);
    try {
      const res = await fetch('/api/internal/office/capture-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: label.trim(), ...(orderHint.trim() ? { orderHint: orderHint.trim() } : {}) }),
      });
      if (res.ok) {
        const body = (await res.json()) as { label: string; url: string };
        setCreated({ label: body.label, url: body.url });
        setLabel('');
        setOrderHint('');
        router.refresh();
        return;
      }
      setError(res.status === 403 ? t('forbidden') : t('error'));
    } catch {
      setError(t('error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mb-8 flex max-w-xl flex-col gap-4 rounded-lg bg-panel p-4" noValidate>
      <h2 className="text-2xl font-semibold">{t('heading')}</h2>
      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg bg-bad-bg p-3 text-base font-semibold text-bad">
          <OctagonAlert aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {created && (
        <div role="status" className="flex items-start gap-2 rounded-lg bg-ok-bg p-3 text-base font-semibold text-ok">
          <CircleCheck aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
          <div className="min-w-0">
            <p>{t('created', { label: created.label })}</p>
            <p className="mt-1 font-normal text-ink">
              {t('urlLabel')}:{' '}
              <span data-testid="created-url" className="break-all">
                {created.url}
              </span>
            </p>
          </div>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor="cl-label" className="text-base font-semibold">
          {t('label')}
        </label>
        <input
          id="cl-label"
          name="label"
          maxLength={80}
          required
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          aria-describedby="cl-label-hint"
          className={INPUT}
        />
        <p id="cl-label-hint" className="text-base text-ink-muted">
          {t('labelHint')}
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="cl-hint" className="text-base font-semibold">
          {t('orderHint')}
        </label>
        <input
          id="cl-hint"
          name="orderHint"
          maxLength={80}
          value={orderHint}
          onChange={(e) => setOrderHint(e.target.value)}
          className={INPUT}
        />
      </div>
      <Button type="submit" block={false} disabled={busy || label.trim().length === 0}>
        {busy ? t('submitting') : t('submit')}
      </Button>
    </form>
  );
}
