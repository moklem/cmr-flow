'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/Button';
import type { GateAction, GateState } from '@/lib/client/quality-gate';
import type { QualityReason } from '@/lib/client/quality';

type Props = {
  state: GateState;
  onAction: (action: GateAction) => void;
};

const HEADING: Record<QualityReason, 'qualityBlurry' | 'qualityDark' | 'qualityBright' | 'qualitySmall'> = {
  blurry: 'qualityBlurry',
  dark: 'qualityDark',
  bright: 'qualityBright',
  small: 'qualitySmall',
};

const REASON: Record<
  QualityReason,
  'qualityReasonBlurry' | 'qualityReasonDark' | 'qualityReasonBright' | 'qualityReasonSmall'
> = {
  blurry: 'qualityReasonBlurry',
  dark: 'qualityReasonDark',
  bright: 'qualityReasonBright',
  small: 'qualityReasonSmall',
};

/**
 * Strict quality gate on a native <dialog> (focus trap and Escape come with it). Retake is the
 * primary, autofocused action and Escape means Retake; keeping a failed photo takes two steps.
 */
export function QualitySheet({ state, onAction }: Props) {
  const t = useTranslations('field');
  const ref = useRef<HTMLDialogElement>(null);
  const open = state.step === 'failed' || state.step === 'confirmKeep';

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="quality-sheet-title"
      onCancel={(e) => {
        e.preventDefault();
        onAction({ type: 'cancel' });
      }}
      className="fixed inset-x-0 top-auto bottom-0 m-0 mx-auto w-full max-w-[480px] rounded-t-2xl border-2 border-ink bg-surface p-4 text-ink backdrop:bg-black/60"
    >
      {state.step === 'failed' ? (
        <div className="flex flex-col gap-4">
          <h2 id="quality-sheet-title" className="text-xl font-semibold">
            {t(HEADING[state.reasons[0]!])}
          </h2>
          <ul className="list-disc pl-6 text-lg">
            {state.reasons.map((r) => (
              <li key={r}>{t(REASON[r])}</li>
            ))}
          </ul>
          <p className="text-lg">{t('qualityWhy')}</p>
          <Button autoFocus onClick={() => onAction({ type: 'retake' })}>
            {t('retakePhoto')}
          </Button>
          <Button variant="secondary" onClick={() => onAction({ type: 'sendAnyway' })}>
            {t('qualitySendAnyway')}
          </Button>
        </div>
      ) : null}
      {state.step === 'confirmKeep' ? (
        <div className="flex flex-col gap-4">
          <h2 id="quality-sheet-title" className="text-xl font-semibold">
            {t('qualityKeepHeading')}
          </h2>
          <p className="text-lg">{t('qualityKeepBody')}</p>
          <Button autoFocus onClick={() => onAction({ type: 'retake' })}>
            {t('retakePhoto')}
          </Button>
          <Button variant="secondary" onClick={() => onAction({ type: 'keep' })}>
            {t('qualityKeepConfirm')}
          </Button>
        </div>
      ) : null}
    </dialog>
  );
}
