'use client';

import { Check } from 'lucide-react';
import { useLocale } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { LOCALES, LOCALE_NAMES, type Locale } from '@/i18n/locales';

type Props = { onChosen?: (locale: Locale) => void; layout?: 'column' | 'grid' | 'fill' };

/** Four language buttons with native names, no flags: a 56 px column, a 2x2 grid of 48 px buttons, or a 2x2 grid that fills the height it is given. */
export function LanguageList({ onChosen, layout = 'column' }: Props) {
  const current = useLocale();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function choose(locale: Locale) {
    if (locale !== current) {
      setBusy(true);
      try {
        await fetch('/api/internal/locale', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ locale }),
        });
        router.refresh();
      } catch {
        // Offline: keep the current language; nothing else depends on it.
      } finally {
        setBusy(false);
      }
    }
    onChosen?.(locale);
  }

  return (
    <div
      role="radiogroup"
      className={
        layout === 'fill'
          ? 'grid min-h-0 flex-1 grid-cols-2 auto-rows-fr gap-2'
          : layout === 'grid'
            ? 'grid grid-cols-2 gap-2'
            : 'flex flex-col gap-2'
      }
    >
      {LOCALES.map((locale) => {
        const selected = locale === current;
        return (
          <button
            key={locale}
            type="button"
            role="radio"
            aria-checked={selected}
            lang={locale}
            disabled={busy}
            onClick={() => void choose(locale)}
            className={`flex ${layout === 'column' ? 'min-h-14' : 'min-h-12'} w-full items-center justify-between rounded-lg border-2 px-4 text-lg font-semibold ${
              selected ? 'border-accent bg-info-bg' : 'border-line bg-surface'
            }`}
          >
            <span>{LOCALE_NAMES[locale]}</span>
            {selected ? <Check aria-hidden="true" size={24} className="text-accent" /> : null}
          </button>
        );
      })}
    </div>
  );
}
