'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/Button';
import type { QualityReason } from '@/lib/client/quality';

type Props = {
  /** Reasons to show; the first one picks the heading. Null closes the sheet. */
  reasons: QualityReason[] | null;
  onRetake: () => void;
  onUseAnyway: () => void;
};

const HEADING: Record<QualityReason, 'qualityBlurry' | 'qualityDark' | 'qualityBright' | 'qualitySmall'> = {
  blurry: 'qualityBlurry',
  dark: 'qualityDark',
  bright: 'qualityBright',
  small: 'qualitySmall',
};

/** Bottom sheet on a native <dialog>: focus trap and Escape come with it. Escape means Retake. */
export function QualitySheet({ reasons, onRetake, onUseAnyway }: Props) {
  const t = useTranslations('field');
  const ref = useRef<HTMLDialogElement>(null);
  const open = reasons !== null && reasons.length > 0;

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
        onRetake();
      }}
      className="fixed inset-x-0 top-auto bottom-0 m-0 mx-auto w-full max-w-[480px] rounded-t-2xl border-2 border-ink bg-surface p-4 text-ink backdrop:bg-black/60"
    >
      {open ? (
        <div className="flex flex-col gap-4">
          <h2 id="quality-sheet-title" className="text-xl font-semibold">
            {t(HEADING[reasons[0]!])}
          </h2>
          <Button onClick={onRetake}>{t('retakePhoto')}</Button>
          <Button variant="secondary" onClick={onUseAnyway}>
            {t('useAnyway')}
          </Button>
        </div>
      ) : null}
    </dialog>
  );
}
