'use client';

import { Check } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { VerifyQr } from '@/components/field/VerifyQr';
import { Button } from '@/components/ui/Button';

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
    <section aria-live="polite" className="flex flex-col gap-4 pt-6">
      <h1 className="flex items-center gap-2 text-2xl font-semibold">
        <Check aria-hidden="true" size={28} className="text-ok" />
        {t('sentHeading')}
      </h1>
      <div>
        <p className="text-base text-ink-muted">{t('receiptLabel')}</p>
        <p data-testid="receipt-number" className="font-mono text-[32px] leading-tight font-semibold tracking-[0.04em] select-all">
          {publicId}
        </p>
      </div>
      <p className="text-lg">{t('receiptBody')}</p>
      <p className="text-lg">{t('doneOfficeChecks')}</p>
      {viewUrl ? <VerifyQr viewUrl={viewUrl} /> : null}
      <div className="flex flex-col gap-3">
        <Button variant="secondary" onClick={() => void copy()}>
          {copied ? t('copied') : t('copyNumber')}
        </Button>
        <Link
          href={`/status/${encodeURIComponent(statusToken)}`}
          className="inline-flex min-h-12 w-full items-center justify-center rounded-lg border-2 border-ink px-4 text-lg font-semibold"
        >
          {t('checkStatus')}
        </Link>
        <Button onClick={onScanNext}>{t('scanNext')}</Button>
      </div>
    </section>
  );
}
