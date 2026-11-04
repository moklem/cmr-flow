'use client';

import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { FieldScreen } from './FieldScreen';

export const MOMENTS = ['delivery_pod', 'pickup', 'terminal_arrival'] as const;
export type Moment = (typeof MOMENTS)[number];

const COPY: Record<Moment, { title: 'momentDelivery' | 'momentPickup' | 'momentTerminal'; help: 'momentDeliveryHelp' | 'momentPickupHelp' | 'momentTerminalHelp' }> = {
  delivery_pod: { title: 'momentDelivery', help: 'momentDeliveryHelp' },
  pickup: { title: 'momentPickup', help: 'momentPickupHelp' },
  terminal_arrival: { title: 'momentTerminal', help: 'momentTerminalHelp' },
};

type Props = { value: Moment; onChange: (m: Moment) => void; onNext: () => void; orderRef?: string };

/** F2: three 72 px radio-style buttons; Delivery (proof of delivery) is preselected. */
export function MomentStep({ value, onChange, onNext, orderRef }: Props) {
  const t = useTranslations('field');
  return (
    <FieldScreen primary={<Button onClick={onNext}>{t('next')}</Button>}>
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold">{t('momentHeading')}</h1>
        {orderRef ? (
          <div>
            <Chip tone="info">{t('orderChip', { ref: orderRef })}</Chip>
          </div>
        ) : null}
      </div>
      <div role="radiogroup" aria-label={t('momentHeading')} className="flex min-h-0 flex-1 flex-col gap-3">
        {MOMENTS.map((m) => {
          const selected = m === value;
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(m)}
              className={`flex min-h-[72px] w-full flex-1 items-center justify-between gap-2 rounded-lg border-2 px-4 py-2 text-left ${
                selected ? 'border-accent bg-info-bg' : 'border-line bg-surface'
              }`}
            >
              <span className="flex flex-col">
                <span className="text-xl font-semibold">{t(COPY[m].title)}</span>
                <span className="text-base text-ink-muted">{t(COPY[m].help)}</span>
              </span>
              {selected ? <Check aria-hidden="true" size={24} className="shrink-0 text-accent" /> : null}
            </button>
          );
        })}
      </div>
    </FieldScreen>
  );
}
