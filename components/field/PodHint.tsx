'use client';

import { TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';

type Props = {
  busy: boolean;
  error: 'confirmError' | null;
  /** Back to the pages step for a new capture of the same moment. */
  onRetake: () => void;
  /** The person says the signature is on the page: acknowledgement only, not evidence. */
  onPresent: () => void;
  /** The person says the receiver did not sign. */
  onNotSigned: () => void;
};

/**
 * F7: blocking. It replaces the confirm view when no receiver signature or stamp was found in
 * box 24 (or when the person taps "The receiver did not sign"). Leaving needs one of the three
 * choices; there is no way to skip it.
 */
export function PodHint({ busy, error, onRetake, onPresent, onNotSigned }: Props) {
  const t = useTranslations('field');
  return (
    <section aria-labelledby="pod-heading" className="flex flex-col gap-4">
      <div role="alert" className="rounded-lg border-2 border-bad bg-bad-bg p-4 text-bad">
        <h1 id="pod-heading" className="flex items-start gap-2 text-2xl font-semibold">
          <TriangleAlert aria-hidden="true" size={28} className="mt-1 shrink-0" />
          <span>{t('podHeading')}</span>
        </h1>
      </div>
      <p className="text-lg">{t('podConsequence')}</p>
      {error ? (
        <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
          {t(error)}
        </p>
      ) : null}
      <div role="group" aria-label={t('podChoicesLabel')} className="flex flex-col gap-3">
        <Button disabled={busy} onClick={onRetake}>
          {t('retakePhoto')}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onPresent}>
          {t('itIsThere')}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onNotSigned}>
          {t('notSigned')}
        </Button>
      </div>
    </section>
  );
}
