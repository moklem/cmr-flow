'use client';

import { ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';

export type CrumbStep = 'name' | 'moment' | 'photo' | 'send';

const ORDER: readonly CrumbStep[] = ['name', 'moment', 'photo', 'send'];
const LABEL = { name: 'crumbName', moment: 'crumbMoment', photo: 'crumbPhoto', send: 'crumbSend' } as const;

type Props = {
  current: CrumbStep;
  /** Earlier steps are links back to them; the Send crumb is also a link while a photo is being checked. */
  canGoSend: boolean;
  onGo: (step: 'name' | 'moment' | 'send') => void;
  /** The arrival flow has no workflow choice, so the Type crumb is left out. */
  skipMoment?: boolean;
};

/**
 * Where the driver is in the flow (Name, Type, Photo, Send). Finished steps are buttons that go
 * back to them, so there is always a way back without losing the photos taken so far (SPEC 24.7).
 */
export function Breadcrumbs({ current, canGoSend, onGo, skipMoment = false }: Props) {
  const t = useTranslations('field');
  const order = skipMoment ? ORDER.filter((s) => s !== 'moment') : ORDER;
  const currentIndex = order.indexOf(current);

  return (
    <nav aria-label={t('crumbsLabel')} data-testid="breadcrumbs" className="min-w-0 flex-1">
      <ol className="flex items-center gap-0.5">
        {order.map((step, i) => {
          const isCurrent = step === current;
          const done = i < currentIndex;
          const linkable =
            !isCurrent && (step === 'name' || step === 'moment' ? done : step === 'send' && canGoSend);
          return (
            <li key={step} className="flex min-w-0 items-center gap-0.5">
              {i > 0 ? <ChevronRight aria-hidden="true" size={16} className="shrink-0 text-ink-muted" /> : null}
              {linkable ? (
                <button
                  type="button"
                  onClick={() => onGo(step as 'name' | 'moment' | 'send')}
                  className="inline-flex min-h-12 min-w-12 items-center justify-center px-1.5 text-base font-semibold text-accent underline underline-offset-4"
                >
                  {t(LABEL[step])}
                </button>
              ) : (
                <span
                  aria-current={isCurrent ? 'step' : undefined}
                  className={`inline-flex min-h-12 items-center px-1.5 text-base ${
                    isCurrent ? 'border-b-4 border-ink font-bold text-ink' : done ? 'text-ink' : 'text-ink-muted'
                  }`}
                >
                  {t(LABEL[step])}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
