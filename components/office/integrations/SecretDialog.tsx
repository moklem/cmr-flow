'use client';

import { Check, KeyRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';

type Kind = 'apiKey' | 'webhook';

type Props = {
  /** The plaintext, or null when closed. The parent holds it in state only and clears it on close. */
  secret: string | null;
  kind: Kind;
  onClose: () => void;
};

/**
 * Shows a secret exactly once on a native <dialog> (focus trap and Escape come with it). The value
 * is never written to storage or the URL; closing clears it in the parent.
 */
export function SecretDialog({ secret, kind, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const id = useId();
  const open = secret !== null;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      closeBtn.current?.focus();
    } else if (!open && d.open) {
      d.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-warning`}
      data-testid="secret-dialog"
      className="m-auto w-full max-w-xl rounded-lg border-2 border-ink bg-surface p-6 text-ink backdrop:bg-black/50"
    >
      {secret !== null && (
        <SecretBody
          secret={secret}
          kind={kind}
          titleId={`${id}-title`}
          warningId={`${id}-warning`}
          closeBtn={closeBtn}
          onClose={onClose}
        />
      )}
    </dialog>
  );
}

type BodyProps = {
  secret: string;
  kind: Kind;
  titleId: string;
  warningId: string;
  closeBtn: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
};

function SecretBody({ secret, kind, titleId, warningId, closeBtn, onClose }: BodyProps) {
  const t = useTranslations('admin.secret');
  // Local state: it vanishes with the component when the dialog closes.
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');

  async function copyIt() {
    try {
      await navigator.clipboard.writeText(secret);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h2 id={titleId} className="flex items-center gap-2 text-2xl font-semibold">
        <KeyRound aria-hidden="true" size={24} />
        {kind === 'apiKey' ? t('keyTitle') : t('webhookTitle')}
      </h2>
      <p id={warningId} className="rounded-lg bg-warn-bg p-3 text-base font-semibold text-warn">
        {kind === 'apiKey' ? t('keyWarning') : t('webhookWarning')}
      </p>
      <div className="flex flex-col gap-1">
        <span className="text-base font-semibold">{t('valueLabel')}</span>
        <code
          data-testid="secret-value"
          className="block rounded-lg border-2 border-line bg-panel p-3 font-mono text-base break-all select-all"
        >
          {secret}
        </code>
      </div>
      {copy === 'failed' && (
        <p role="alert" className="text-base font-semibold text-bad">
          {t('copyFailed')}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={copyIt}
          className="inline-flex min-h-12 items-center gap-2 rounded-lg border-2 border-ink bg-surface px-4 text-base font-semibold"
        >
          {copy === 'copied' && <Check aria-hidden="true" size={20} />}
          {copy === 'copied' ? t('copied') : t('copy')}
        </button>
        <button
          ref={closeBtn}
          type="button"
          onClick={onClose}
          className="min-h-12 rounded-lg border-2 border-accent bg-accent px-4 text-base font-semibold text-on-accent"
        >
          {t('close')}
        </button>
      </div>
    </div>
  );
}
