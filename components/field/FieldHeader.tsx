'use client';

import { Globe } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { useStoredContact } from '@/lib/client/contact';
import { normalizeContact } from '@/lib/contact/normalize';
import { LOCALE_NAMES, isLocale } from '@/i18n/locales';
import { ContactSheet } from './ContactSheet';
import { LanguageList } from './LanguageList';

type Props = {
  onChangeName?: () => void;
  /** The breadcrumbs of the flow; they replace the app name and the language button shrinks to its icon. */
  crumbs?: ReactNode;
};

export function FieldHeader({ onChangeName, crumbs }: Props) {
  const t = useTranslations('field');
  const tc = useTranslations('common');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [changingContact, setChangingContact] = useState(false);
  const contact = useStoredContact();
  const savedDisplay = contact ? normalizeContact(contact.channel, contact.value) : null;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const name = isLocale(locale) ? LOCALE_NAMES[locale] : locale;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <header className="flex min-h-14 shrink-0 items-center justify-between gap-2 py-1">
      {crumbs ?? (
        <div className="flex min-w-0 flex-col">
          <p className="truncate text-xl leading-tight font-semibold">{tc('appName')}</p>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('languageButton', { name })}
        className="inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center gap-2 rounded-lg border-2 border-line px-3 text-lg font-semibold"
      >
        <Globe aria-hidden="true" size={24} />
        <span className={crumbs ? 'sr-only' : undefined}>{name}</span>
      </button>
      <dialog
        ref={dialogRef}
        onClose={() => setOpen(false)}
        aria-labelledby="language-dialog-title"
        className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[448px] overflow-y-auto rounded-lg border-2 border-ink bg-surface p-4 text-ink backdrop:bg-black/60"
      >
        <h2 id="language-dialog-title" className="mb-4 text-xl font-semibold">
          {t('languageDialogTitle')}
        </h2>
        <LanguageList onChosen={() => setOpen(false)} />
        {contact ? (
          <p data-testid="saved-contact" className="mt-4 text-base break-words">
            {t('contactSavedLine', { value: savedDisplay?.ok ? savedDisplay.display : contact.value })}
          </p>
        ) : null}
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
          {contact ? (
            <Button
              variant="secondary"
              onClick={() => {
                setOpen(false);
                setChangingContact(true);
              }}
            >
              {t('changeContact')}
            </Button>
          ) : null}
          <Button variant="text" onClick={() => setOpen(false)}>
            {tc('close')}
          </Button>
        </div>
      </dialog>
      {changingContact ? (
        <ContactSheet mode="change" initial={contact} onDone={() => setChangingContact(false)} />
      ) : null}
    </header>
  );
}
