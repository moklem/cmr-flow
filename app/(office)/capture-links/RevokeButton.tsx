'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

const BTN =
  'inline-flex min-h-12 items-center justify-center rounded-lg border-2 px-4 text-base font-semibold disabled:opacity-60';

/** Admin only (the page decides). Two steps: Revoke, then an explicit confirmation. */
export function RevokeButton({ token, label }: { token: string; label: string }) {
  const t = useTranslations('captureLinks.revoke');
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function revoke() {
    setBusy(true);
    setError(false);
    try {
      const res = await fetch(`/api/internal/office/capture-links/${encodeURIComponent(token)}/revoke`, {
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
        aria-label={t('buttonFor', { label })}
        className={`${BTN} border-bad bg-surface text-bad`}
      >
        {t('button')}
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-2" role="group" aria-label={t('buttonFor', { label })}>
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
