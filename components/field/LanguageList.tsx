'use client';

import { Check } from 'lucide-react';
import { useLocale } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { LOCALES, LOCALE_NAMES, type Locale } from '@/i18n/locales';

type Props = { onChosen?: (locale: Locale) => void };

/** Four full-width 56 px language buttons with native names, no flags. */
export function LanguageList({ onChosen }: Props) {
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
    <div role="radiogroup" className="flex flex-col gap-2">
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
            className={`flex min-h-14 w-full items-center justify-between rounded-lg border-2 px-4 text-lg font-semibold ${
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
