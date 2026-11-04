'use client';

import { Check } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { ContactSheet } from '@/components/field/ContactSheet';
import { VerifyQr } from '@/components/field/VerifyQr';
import { FieldScreen } from '@/components/field/FieldScreen';
import { Button } from '@/components/ui/Button';
import {
  setLastStatusToken,
  syncContact,
  useHydrated,
  useStoredContact,
} from '@/lib/client/contact';

type Props = {
  publicId: string;
  viewUrl: string | null;
  statusToken: string;
  onScanNext: () => void;
};

/**
 * F8, the screen right after Send (FR-B-18): the receipt number, the QR of the read-only record,
 * Copy number, Check status, Scan next. It does not wait for the extraction and shows no result:
 * the office checks the document (SPEC 24.4).
 */
export function DoneStep({ publicId, viewUrl, statusToken, onScanNext }: Props) {
  const t = useTranslations('field');
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydrated = useHydrated();
  const contact = useStoredContact();
  // "Not now" hides the sheet for this receipt only; the next receipt asks again (SPEC 24.8).
  const [later, setLater] = useState(false);

  // Remember which receipt a contact is sent with, and send a saved contact again, silently: this
  // covers a failed first send, a database reset and refreshes the retention clock (SPEC 24.8).
  useEffect(() => {
    setLastStatusToken(statusToken);
    void syncContact();
  }, [statusToken]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  async function copy() {
    try {
      await navigator.clipboard.writeText(publicId);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 3000);
    } catch {
      // Clipboard not available (plain http, old WebView): the number is selectable text.
    }
  }

  return (
    <>
      <FieldScreen
        bodyProps={{ 'aria-live': 'polite' }}
        secondary={
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" className="px-2" onClick={() => void copy()}>
              {copied ? t('copied') : t('copyNumber')}
            </Button>
            <Link
              href={`/status/${encodeURIComponent(statusToken)}`}
              className="inline-flex min-h-12 w-full items-center justify-center rounded-lg border-2 border-ink px-2 text-center text-lg font-semibold"
            >
              {t('checkStatus')}
            </Link>
          </div>
        }
        primary={<Button onClick={onScanNext}>{t('scanNext')}</Button>}
      >
        <h1 className="flex items-center gap-2 text-xl font-semibold">
          <Check aria-hidden="true" size={28} className="text-ok" />
          {t('sentHeading')}
        </h1>
        <div>
          <p className="text-base text-ink-muted">{t('receiptLabel')}</p>
          <p
            data-testid="receipt-number"
            className="font-mono text-[32px] leading-tight font-semibold tracking-[0.04em] select-all"
          >
            {publicId}
          </p>
        </div>
        <p className="text-base">{t('receiptBody')}</p>
        <p className="text-base">{t('doneOfficeChecks')}</p>
        {viewUrl ? <VerifyQr viewUrl={viewUrl} /> : null}
      </FieldScreen>
      {hydrated && !contact && !later ? (
        <ContactSheet mode="first" onDone={() => undefined} onLater={() => setLater(true)} />
      ) : null}
    </>
  );
}
