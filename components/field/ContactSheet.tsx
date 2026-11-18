'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { saveContact, syncContact } from '@/lib/client/contact';
import {
  contactsMatch,
  normalizeContact,
  type ContactChannel,
  type ContactReason,
} from '@/lib/contact/normalize';
import { FieldScreen } from './FieldScreen';

type Props = {
  /** 'first' is asked on the receipt screen; 'change' is opened from the header menu. */
  mode: 'first' | 'change';
  initial?: { channel: ContactChannel; value: string } | null;
  onDone: () => void;
  /** "Not now" in first mode: the sheet comes back on the next receipt. */
  onLater?: () => void;
};

const REASON_KEY = {
  phoneNeedsCountryCode: 'contactErrorPhoneNeedsCountryCode',
  phoneInvalid: 'contactErrorPhoneInvalid',
  emailInvalid: 'contactErrorEmailInvalid',
} as const;

/**
 * The driver gives ONE contact, mobile number or email, typed twice (SPEC 24.8). Used for the first
 * entry (over the receipt screen) and for "Change contact". A full-height layer built from
 * FieldScreen, so it fits 360x640 without scrolling and Confirm sits at the usual primary position.
 */
export function ContactSheet({ mode, initial, onDone, onLater }: Props) {
  const t = useTranslations('field');
  const [channel, setChannel] = useState<ContactChannel>(initial?.channel ?? 'PHONE');
  const [first, setFirst] = useState(initial?.value ?? '');
  const [again, setAgain] = useState('');
  const [firstBlurred, setFirstBlurred] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const radioRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const messageId = useId();

  useEffect(() => {
    radioRef.current?.focus();
  }, []);

  const phone = channel === 'PHONE';
  const n1 = normalizeContact(channel, first);
  const matches = contactsMatch(channel, first, again);
  const touched = again.trim() !== '' || attempted;

  let message: { text: string; tone: 'muted' | 'bad' | 'ok' };
  if (touched && !n1.ok && first.trim() !== '') {
    message = { text: t(REASON_KEY[n1.reason as Exclude<ContactReason, 'empty'>]), tone: 'bad' };
  } else if (touched && !matches) {
    message = { text: t('contactMismatch'), tone: 'bad' };
  } else if (matches && n1.ok) {
    message = { text: t('contactWillSave', { value: n1.display }), tone: 'ok' };
  } else if (firstBlurred && !n1.ok && first.trim() !== '') {
    message = { text: t(REASON_KEY[n1.reason as Exclude<ContactReason, 'empty'>]), tone: 'bad' };
  } else {
    message = { text: t(phone ? 'contactPhoneHelp' : 'contactEmailHelp'), tone: 'muted' };
  }

  function choose(next: ContactChannel) {
    if (next === channel) return;
    setChannel(next);
    setFirst('');
    setAgain('');
    setFirstBlurred(false);
    setAttempted(false);
  }

  function close() {
    if (mode === 'first') onLater?.();
    else onDone();
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setAttempted(true);
    if (!matches || !n1.ok) return;
    saveContact({ channel, value: n1.value });
    void syncContact();
    onDone();
  }

  const radio = (value: ContactChannel, label: string, ref?: React.Ref<HTMLButtonElement>) => (
    <button
      ref={ref}
      type="button"
      role="radio"
      aria-checked={channel === value}
      onClick={() => choose(value)}
      className={`min-h-12 rounded-lg border-2 px-3 text-lg font-semibold ${
        channel === value
          ? 'border-accent bg-accent text-on-accent'
          : 'border-ink bg-surface text-ink'
      }`}
    >
      {label}
    </button>
  );

  const inputClass = 'min-h-12 w-full rounded-lg border-2 border-line bg-surface px-4 text-lg';
  const inputProps = {
    type: phone ? ('tel' as const) : ('email' as const),
    inputMode: phone ? ('tel' as const) : ('email' as const),
    maxLength: 320,
    autoCapitalize: 'none' as const,
    autoCorrect: 'off',
    spellCheck: false,
    'aria-describedby': messageId,
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="contact-sheet"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
      }}
      className="fixed inset-0 z-50 bg-surface"
    >
      <div className="mx-auto flex h-screen w-full max-w-[480px] flex-col px-4 pt-2 supports-[height:100dvh]:h-dvh">
        <FieldScreen
          compact
          formProps={{ onSubmit: submit, noValidate: true }}
          secondary={
            <Button variant="secondary" onClick={close}>
              {mode === 'first' ? t('contactLater') : t('contactCancel')}
            </Button>
          }
          primary={
            <Button type="submit" disabled={!(matches && n1.ok)}>
              {t('contactConfirm')}
            </Button>
          }
        >
          <h1 id={titleId} className="text-xl leading-tight font-semibold">
            {t('contactHeading')}
          </h1>
          <p className="text-base leading-snug">{t('contactWhy')}</p>
          <p className="text-base leading-snug">{t('contactWhich')}</p>
          <p className="text-base leading-snug text-ink-muted">{t('contactWho')}</p>
          <div role="radiogroup" aria-label={t('contactType')} className="grid grid-cols-2 gap-2">
            {radio('PHONE', t('contactPhone'), radioRef)}
            {radio('EMAIL', t('contactEmail'))}
          </div>
          <label className="flex flex-col gap-1 text-base font-semibold">
            {phone ? t('contactPhoneLabel') : t('contactEmailLabel')}
            <input
              {...inputProps}
              name="contact"
              autoComplete={phone ? 'tel' : 'email'}
              value={first}
              onChange={(e) => setFirst(e.target.value)}
              onBlur={() => setFirstBlurred(true)}
              className={`${inputClass} font-normal`}
            />
          </label>
          <label className="flex flex-col gap-1 text-base font-semibold">
            {t('contactRepeat')}
            <input
              {...inputProps}
              name="contact-repeat"
              autoComplete="off"
              value={again}
              onChange={(e) => setAgain(e.target.value)}
              className={`${inputClass} font-normal`}
            />
          </label>
          <p
            id={messageId}
            role="status"
            data-testid="contact-message"
            className={`text-base leading-snug font-semibold ${
              message.tone === 'bad'
                ? 'text-bad'
                : message.tone === 'ok'
                  ? 'text-ok'
                  : 'font-normal text-ink-muted'
            }`}
          >
            {message.text}
          </p>
        </FieldScreen>
      </div>
    </div>
  );
}
