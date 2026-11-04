'use client';

import { useTranslations } from 'next-intl';
import { confirmTextKey } from '@/lib/client/attestation';
import type { CaptureMeta } from '@/lib/client/types';

type Props = {
  moment: CaptureMeta['moment'];
  ticked: boolean;
  onChange: (ticked: boolean) => void;
  disabled: boolean;
};

/**
 * The driver's one confirmation before Send (SPEC 24.5): a single required checkbox that covers
 * "photo readable and complete" and "CMR signed for this moment". Never pre-ticked.
 */
export function AttestationPanel({ moment, ticked, onChange, disabled }: Props) {
  const t = useTranslations('field');
  return (
    <section
      aria-labelledby="attest-heading"
      data-testid="attestation-panel"
      className="flex flex-col gap-3 rounded-lg border-2 border-ink bg-panel p-4"
    >
      <h2 id="attest-heading" className="text-xl font-semibold">
        {t('attestHeading')}
      </h2>
      <label className="flex min-h-12 items-start gap-3 text-lg">
        <input
          type="checkbox"
          data-testid="attest-checkbox"
          checked={ticked}
          disabled={disabled}
          required
          onChange={(e) => onChange(e.target.checked)}
          className="mt-0.5 h-7 w-7 shrink-0 accent-accent"
        />
        <span>{t(confirmTextKey(moment))}</span>
      </label>
      <p className="text-base text-ink-muted">{t('attestExplain')}</p>
    </section>
  );
}
