'use client';

import { Globe } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { LOCALE_NAMES, isLocale } from '@/i18n/locales';
import { LanguageList } from './LanguageList';

type Props = { onChangeName?: () => void };

export function FieldHeader({ onChangeName }: Props) {
  const t = useTranslations('field');
  const tc = useTranslations('common');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const name = isLocale(locale) ? LOCALE_NAMES[locale] : locale;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <header className="flex items-center justify-between gap-2 py-4">
      <p className="text-2xl font-semibold">{tc('appName')}</p>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('languageButton', { name })}
        className="inline-flex min-h-12 min-w-12 items-center justify-center gap-2 rounded-lg border-2 border-line px-3 text-lg font-semibold"
      >
        <Globe aria-hidden="true" size={24} />
        <span>{name}</span>
      </button>
      <dialog
        ref={dialogRef}
        onClose={() => setOpen(false)}
        aria-labelledby="language-dialog-title"
        className="m-auto w-[calc(100%-2rem)] max-w-[448px] rounded-lg border-2 border-ink bg-surface p-4 text-ink backdrop:bg-black/60"
      >
        <h2 id="language-dialog-title" className="mb-4 text-xl font-semibold">
          {t('languageDialogTitle')}
        </h2>
        <LanguageList onChosen={() => setOpen(false)} />
        <div className="mt-4 flex flex-col gap-2">
          {onChangeName ? (
            <Button
              variant="secondary"
              onClick={() => {
                setOpen(false);
                onChangeName();
              }}
            >
              {t('changeName')}
            </Button>
          ) : null}
          <Button variant="text" onClick={() => setOpen(false)}>
            {tc('close')}
          </Button>
        </div>
      </dialog>
    </header>
  );
}
