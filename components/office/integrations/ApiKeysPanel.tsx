'use client';

import { CircleCheck, CircleSlash, OctagonAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { SecretDialog } from './SecretDialog';

const INPUT = 'min-h-12 w-full rounded-lg border-2 border-line bg-panel px-3 text-lg';
const BTN =
  'inline-flex min-h-12 items-center justify-center rounded-lg border-2 px-4 text-base font-semibold disabled:opacity-60';

/** Dates are formatted by the page (server) so that server and browser time zones cannot disagree. */
export type ApiKeyRow = {
  id: string;
  name: string;
  prefix: string | null;
  createdLabel: string;
  lastUsedLabel: string | null;
  revoked: boolean;
};

function RevokeKey({ row }: { row: ApiKeyRow }) {
  const t = useTranslations('admin.keys.revoke');
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function revoke() {
    setBusy(true);
    setError(false);
    try {
      const res = await fetch(`/api/internal/office/api-keys/${encodeURIComponent(row.id)}/revoke`, {
        method: 'POST',
      });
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
        aria-label={t('buttonFor', { name: row.name })}
        className={`${BTN} border-bad bg-surface text-bad`}
      >
        {t('button')}
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-2" role="group" aria-label={t('buttonFor', { name: row.name })}>
      <p className="text-base font-semibold">{t('confirm')}</p>
      {error && (
        <p role="alert" className="text-base font-semibold text-bad">
          {t('error')}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={revoke} disabled={busy} className={`${BTN} border-bad bg-bad text-on-accent`}>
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

export function ApiKeysPanel({ keys }: { keys: ApiKeyRow[] }) {
  const t = useTranslations('admin.keys');
  const router = useRouter();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The plaintext lives only here and is cleared when the dialog closes.
  const [secret, setSecret] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/internal/office/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      });
      if (res.ok) {
        const body = (await res.json()) as { key: string };
        setSecret(body.key);
        setName('');
        router.refresh();
        return;
      }
      const code = ((await res.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code;
      setError(res.status === 403 ? t('form.forbidden') : code === 'LIMIT_REACHED' ? t('form.limit') : t('form.error'));
    } catch {
      setError(t('form.error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section data-testid="api-keys" aria-labelledby="keys-heading" className="mb-12">
      <h2 id="keys-heading" className="mb-2 text-2xl font-semibold">
        {t('heading')}
      </h2>
      <p className="mb-4 max-w-prose">{t('intro')}</p>

      <form onSubmit={submit} className="mb-6 flex max-w-xl flex-col gap-3 rounded-lg bg-panel p-4" noValidate>
        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-lg bg-bad-bg p-3 text-base font-semibold text-bad">
            <OctagonAlert aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <label htmlFor="key-name" className="text-base font-semibold">
            {t('form.name')}
          </label>
          <input
            id="key-name"
            name="name"
            maxLength={60}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-describedby="key-name-hint"
            className={INPUT}
          />
          <p id="key-name-hint" className="text-base text-ink-muted">
            {t('form.nameHint')}
          </p>
        </div>
        <Button type="submit" block={false} disabled={busy || name.trim().length === 0}>
          {busy ? t('form.submitting') : t('form.submit')}
        </Button>
      </form>

      {keys.length === 0 ? (
        <p className="rounded-lg bg-panel p-6 text-xl font-semibold">{t('empty')}</p>
      ) : (
        <table className="w-full border-collapse text-left text-base">
          <thead>
            <tr className="border-b-2 border-ink">
              <th scope="col" className="py-2 pr-4">
                {t('table.name')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.prefix')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.created')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.lastUsed')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.status')}
              </th>
              <th scope="col" className="py-2">
                {t('table.actions')}
              </th>
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k.id} data-testid="api-key-row" data-revoked={k.revoked} className="border-b border-line-soft align-top">
                <th scope="row" className="py-3 pr-4 font-semibold break-words">
                  {k.name}
                </th>
                <td className="py-3 pr-4 font-mono" data-testid="api-key-prefix">
                  {k.prefix ? `${k.prefix}...` : '-'}
                </td>
                <td className="py-3 pr-4">{k.createdLabel}</td>
                <td className="py-3 pr-4">{k.lastUsedLabel ?? t('neverUsed')}</td>
                <td className="py-3 pr-4">
                  <span className={`inline-flex items-center gap-1 font-semibold ${k.revoked ? 'text-bad' : 'text-ok'}`}>
                    {k.revoked ? (
                      <CircleSlash aria-hidden="true" size={20} />
                    ) : (
                      <CircleCheck aria-hidden="true" size={20} />
                    )}
                    {k.revoked ? t('status.revoked') : t('status.active')}
                  </span>
                </td>
                <td className="py-3">{!k.revoked && <RevokeKey row={k} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <SecretDialog secret={secret} kind="apiKey" onClose={() => setSecret(null)} />
    </section>
  );
}
