'use client';

import { OctagonAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { FIRING_EVENT_TYPES, RESERVED_EVENT_TYPES } from '@/lib/webhooks/events';
import { SecretDialog } from './SecretDialog';

const INPUT = 'min-h-12 w-full rounded-lg border-2 border-line bg-panel px-3 text-lg';
const BTN =
  'inline-flex min-h-12 items-center justify-center rounded-lg border-2 px-4 text-base font-semibold disabled:opacity-60';

export type WebhookRow = { id: string; url: string; events: string[]; createdLabel: string };

function DeleteWebhook({ row }: { row: WebhookRow }) {
  const t = useTranslations('admin.webhooks.delete');
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function del() {
    setBusy(true);
    setError(false);
    try {
      const res = await fetch(`/api/internal/office/webhooks/${encodeURIComponent(row.id)}`, { method: 'DELETE' });
      if (res.ok) {
        setConfirming(false);
        router.refresh();
        return;
      }
      setError(true);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        aria-label={t('buttonFor', { url: row.url })}
        className={`${BTN} border-bad bg-surface text-bad`}
      >
        {t('button')}
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-2" role="group" aria-label={t('buttonFor', { url: row.url })}>
      <p className="text-base font-semibold">{t('confirm')}</p>
      {error && (
        <p role="alert" className="text-base font-semibold text-bad">
          {t('error')}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={del} disabled={busy} className={`${BTN} border-bad bg-bad text-on-accent`}>
          {busy ? t('working') : t('confirmYes')}
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          disabled={busy}
          className={`${BTN} border-ink bg-surface`}
        >
          {t('cancel')}
        </button>
      </div>
    </div>
  );
}

export function WebhooksPanel({ webhooks }: { webhooks: WebhookRow[] }) {
  const t = useTranslations('admin.webhooks');
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);

  function toggle(event: string) {
    setEvents((cur) => (cur.includes(event) ? cur.filter((e) => e !== event) : [...cur, event]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/internal/office/webhooks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim(), events }),
      });
      if (res.ok) {
        const body = (await res.json()) as { secret: string };
        setSecret(body.secret);
        setUrl('');
        setEvents([]);
        router.refresh();
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
      const code = body?.error?.code;
      if (res.status === 403) setError(t('form.forbidden'));
      else if (code === 'URL_NOT_ALLOWED') setError(t('form.refused', { reason: body?.error?.message ?? '' }));
      else if (code === 'LIMIT_REACHED') setError(t('form.limit'));
      else setError(t('form.error'));
    } catch {
      setError(t('form.error'));
    } finally {
      setBusy(false);
    }
  }

  const reserved = new Set<string>(RESERVED_EVENT_TYPES);

  return (
    <section data-testid="webhooks" aria-labelledby="webhooks-heading" className="mb-12">
      <h2 id="webhooks-heading" className="mb-2 text-2xl font-semibold">
        {t('heading')}
      </h2>
      <p className="mb-4 max-w-prose">{t('intro')}</p>

      <form onSubmit={submit} className="mb-6 flex max-w-xl flex-col gap-4 rounded-lg bg-panel p-4" noValidate>
        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-lg bg-bad-bg p-3 text-base font-semibold text-bad">
            <OctagonAlert aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <label htmlFor="hook-url" className="text-base font-semibold">
            {t('form.url')}
          </label>
          <input
            id="hook-url"
            name="url"
            type="url"
            inputMode="url"
            maxLength={2000}
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-describedby="hook-url-hint"
            className={INPUT}
          />
          <p id="hook-url-hint" className="text-base text-ink-muted">
            {t('form.urlHint')}
          </p>
        </div>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-base font-semibold">{t('form.events')}</legend>
          {[...FIRING_EVENT_TYPES, ...RESERVED_EVENT_TYPES].map((ev) => (
            <label key={ev} className="flex min-h-12 items-center gap-3 text-base">
              <input
                type="checkbox"
                name="events"
                value={ev}
                checked={events.includes(ev)}
                onChange={() => toggle(ev)}
                className="size-6 shrink-0 accent-accent"
              />
              <span>
                <code className="font-mono">{ev}</code>
                {reserved.has(ev) && <span className="text-ink-muted"> ({t('form.reserved')})</span>}
              </span>
            </label>
          ))}
        </fieldset>
        <Button type="submit" block={false} disabled={busy || url.trim().length === 0 || events.length === 0}>
          {busy ? t('form.submitting') : t('form.submit')}
        </Button>
      </form>

      {webhooks.length === 0 ? (
        <p className="rounded-lg bg-panel p-6 text-xl font-semibold">{t('empty')}</p>
      ) : (
        <table className="w-full border-collapse text-left text-base">
          <thead>
            <tr className="border-b-2 border-ink">
              <th scope="col" className="py-2 pr-4">
                {t('table.url')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.events')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.created')}
              </th>
              <th scope="col" className="py-2">
                {t('table.actions')}
              </th>
            </tr>
          </thead>
          <tbody>
            {webhooks.map((w) => (
              <tr key={w.id} data-testid="webhook-row" className="border-b border-line-soft align-top">
                <th scope="row" className="py-3 pr-4 font-semibold break-all">
                  {w.url}
                </th>
                <td className="py-3 pr-4">
                  <ul className="flex flex-col gap-1">
                    {w.events.map((ev) => (
                      <li key={ev}>
                        <code className="font-mono">{ev}</code>
                      </li>
                    ))}
                  </ul>
                </td>
                <td className="py-3 pr-4">{w.createdLabel}</td>
                <td className="py-3">
                  <DeleteWebhook row={w} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <SecretDialog secret={secret} kind="webhook" onClose={() => setSecret(null)} />
    </section>
  );
}
