'use client';

import { Check, Circle, LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { stepStates, type CaptureStatus, type ProcessingStepKey as Step } from '@/lib/client/status-poll';

export const BACKGROUND_AFTER_MS = 90_000;

type Outcome = 'working' | 'failed' | 'notACmr';

type Props = {
  outcome: Outcome;
  pipelineState: CaptureStatus['pipelineState'] | null;
  publicId: string;
  statusToken: string;
  onScanAgain: () => void;
};

const STEPS: { key: Step; label: 'processReceived' | 'processReading' | 'processChecking' }[] = [
  { key: 'received', label: 'processReceived' },
  { key: 'reading', label: 'processReading' },
  { key: 'checking', label: 'processChecking' },
];

/** F5: three-line step list; after 90 s the background message with the receipt number. */
export function ProcessingStep({ outcome, pipelineState, publicId, statusToken, onScanAgain }: Props) {
  const t = useTranslations('field');
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), BACKGROUND_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  const statusLink = (
    <Link
      href={`/status/${encodeURIComponent(statusToken)}`}
      className="inline-flex min-h-12 w-full items-center justify-center rounded-lg border-2 border-ink px-4 text-lg font-semibold"
    >
      {t('checkStatus')}
    </Link>
  );

  if (outcome === 'failed') {
    return (
      <section aria-live="polite" className="flex flex-col gap-4 pt-4">
        <p role="alert" className="rounded-lg bg-warn-bg p-4 text-lg text-warn">
          {t('extractionFailed', { publicId })}
        </p>
        {statusLink}
        <Button onClick={onScanAgain}>{t('scanNext')}</Button>
      </section>
    );
  }

  if (outcome === 'notACmr') {
    return (
      <section aria-live="polite" className="flex flex-col gap-4 pt-4">
        <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
          {t('notACmr')}
        </p>
        <Button onClick={onScanAgain}>{t('scanAgain')}</Button>
      </section>
    );
  }

  const states = stepStates(pipelineState);
  return (
    <section aria-live="polite" aria-labelledby="processing-heading" className="flex flex-col gap-4 pt-4">
      <h1 id="processing-heading" className="text-2xl font-semibold">
        {t('processingHeading')}
      </h1>
      <ol className="flex flex-col gap-3">
        {STEPS.map(({ key, label }) => {
          const state = states[key];
          return (
            <li key={key} data-step={key} data-state={state} className="flex min-h-12 items-center gap-3 text-lg">
              {state === 'done' ? (
                <Check aria-hidden="true" size={28} className="text-ok" />
              ) : state === 'current' ? (
                <LoaderCircle aria-hidden="true" size={28} className="animate-spin" />
              ) : (
                <Circle aria-hidden="true" size={28} className="text-line" />
              )}
              <span className={state === 'pending' ? 'text-ink-muted' : 'font-semibold'}>{t(label)}</span>
              <span className="sr-only">
                {state === 'done' ? t('processStepDone') : state === 'current' ? t('processStepCurrent') : t('processStepPending')}
              </span>
            </li>
          );
        })}
      </ol>
      {slow ? (
        <div className="flex flex-col gap-3">
          <p data-testid="processing-background" className="rounded-lg bg-info-bg p-4 text-lg text-info">
            {t('processBackground', { publicId })}
          </p>
          {statusLink}
        </div>
      ) : null}
    </section>
  );
}
