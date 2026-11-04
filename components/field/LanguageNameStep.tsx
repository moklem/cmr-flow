'use client';

import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { FieldScreen } from './FieldScreen';
import { LanguageList } from './LanguageList';

type Props = { initialName: string; onDone: (name: string) => void };

/** F1: language (names only) and the name typed once on this phone. */
export function LanguageNameStep({ initialName, onDone }: Props) {
  const t = useTranslations('field');
  const [name, setName] = useState(initialName);
  const [error, setError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const helperId = useId();
  const errorId = useId();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim() === '') {
      setError(true);
      inputRef.current?.focus();
      return;
    }
    onDone(name.trim());
  }

  return (
    <FieldScreen
      formProps={{ onSubmit: submit, noValidate: true }}
      primary={<Button type="submit">{t('continue')}</Button>}
    >
      <section className="flex min-h-0 flex-1 flex-col gap-3">
        <h1 className="text-xl font-semibold">{t('languageHeading')}</h1>
        <LanguageList layout="fill" />
      </section>
      <section className="flex flex-col gap-2">
        <label htmlFor="actor-name" className="text-lg font-semibold">
          {t('nameLabel')}
        </label>
        <input
          ref={inputRef}
          id="actor-name"
          name="name"
          type="text"
          autoComplete="name"
          value={name}
          maxLength={80}
          onChange={(e) => {
            setName(e.target.value);
            if (error) setError(false);
          }}
          aria-invalid={error}
          aria-describedby={error ? `${helperId} ${errorId}` : helperId}
          className={`min-h-14 w-full rounded-lg border-2 bg-surface px-4 text-lg ${
            error ? 'border-bad' : 'border-line'
          }`}
        />
        <p id={helperId} className="text-base text-ink-muted">
          {t('nameHelper')}
        </p>
        {error ? (
          <p id={errorId} role="alert" className="text-base font-semibold text-bad">
            {t('nameError')}
          </p>
        ) : null}
      </section>
    </FieldScreen>
  );
}
