'use client';

import { OctagonAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';

type Props = {
  open: boolean;
  onClose: () => void;
  /** Resolves with an error message to show, or null on success. */
  onConfirm: (reason: string) => Promise<string | null>;
};

/**
 * "Reject this record?" on a native <dialog> (focus trap and Escape come with it). Focus starts in
 * the reason textarea. The only solid-red control in the app (UI-SPEC destructive actions).
 */
export function RejectDialog({ open, onClose, onConfirm }: Props) {
  const t = useTranslations('office.reject');
  const ref = useRef<HTMLDialogElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const descId = useId();
  const errId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      area.current?.focus();
    } else if (!open && d.open) {
      d.close();
    }
  }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setError(t('error'));
      area.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const failure = await onConfirm(reason.trim());
    setBusy(false);
    if (failure) setError(failure);
    else setReason('');
  }

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby={`${descId}-title`}
      className="m-auto w-full max-w-lg rounded-lg border-2 border-ink bg-surface p-6 text-ink backdrop:bg-black/50"
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <h2 id={`${descId}-title`} className="text-2xl font-semibold">
          {t('title')}
        </h2>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${descId}-reason`} className="text-base font-semibold">
            {t('reasonLabel')}
          </label>
          <textarea
            id={`${descId}-reason`}
            ref={area}
            rows={4}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            aria-describedby={`${descId} ${error ? errId : ''}`.trim()}
            aria-invalid={error ? true : undefined}
            className="w-full rounded-lg border-2 border-line bg-panel p-3 text-base"
          />
          <p id={descId} className="text-base text-ink-muted">
            {t('helper')}
          </p>
          {error && (
            <p id={errId} role="alert" className="flex items-center gap-1 text-base font-semibold text-bad">
              <OctagonAlert aria-hidden="true" size={20} />
              {error}
            </p>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-12 rounded-lg border-2 border-ink bg-surface px-4 text-base font-semibold"
          >
            {t('keep')}
          </button>
          <button
            type="submit"
            disabled={busy}
            className="min-h-12 rounded-lg border-2 border-bad bg-bad px-4 text-base font-semibold text-surface disabled:opacity-60"
          >
            {busy ? t('confirming') : t('confirm')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
