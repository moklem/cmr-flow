'use client';

import { LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { Button } from '@/components/ui/Button';
import { markSeen, retryNow } from '@/lib/client/queue';
import type { QueueEntry } from '@/lib/client/types';

type Props = {
  entry: QueueEntry;
  /** 0..1 of the request in flight. */
  progress: number;
  online: boolean;
  onNewPhotos: () => void;
};

/** F4: uploading, queued and error states, then the receipt once the server acknowledged. */
export function UploadStatus({ entry, progress, online, onNewPhotos }: Props) {
  const t = useTranslations('field');

  useEffect(() => {
    if (entry.status === 'SENT' && !entry.seen) void markSeen(entry.captureKey);
  }, [entry.status, entry.seen, entry.captureKey]);

  // The receipt number appears only after the server acknowledged the upload.
  if (entry.status === 'SENT' && entry.result) {
    return (
      <section aria-live="polite">
        <h1 className="mt-4 text-2xl font-semibold">{t('sentHeading')}</h1>
        <p className="mt-6 text-base text-ink-muted">{t('receiptLabel')}</p>
        <p className="font-mono text-[32px] leading-tight font-semibold tracking-[0.04em] select-all">
          {entry.result.publicId}
        </p>
        <p className="mt-4 text-lg">{t('receiptBody')}</p>
        <div className="mt-8">
          <Link
            href={entry.result.viewUrl}
            className="inline-flex min-h-12 w-full items-center justify-center rounded-lg border-2 border-ink px-4 text-lg font-semibold underline"
          >
            {t('checkRecord')}
          </Link>
        </div>
      </section>
    );
  }

  if (entry.status === 'REJECTED') {
    return (
      <section className="flex flex-col gap-4" aria-live="polite">
        <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
          {entry.rejectCode === 'CAPTURE_LINK_INVALID' ? t('linkInvalid') : t('uploadRejected')}
        </p>
        <Button onClick={onNewPhotos}>{t('newPhotos')}</Button>
      </section>
    );
  }

  const failed = entry.attempts > 0 && entry.status === 'QUEUED' && entry.lastError;
  const waiting = entry.status === 'QUEUED' && (!online || entry.attempts > 0);

  if (!waiting && !failed) {
    const pct = Math.round(progress * 100);
    return (
      <section className="flex flex-col gap-3" aria-live="polite">
        <p className="flex items-center gap-2 text-lg">
          <LoaderCircle aria-hidden="true" size={24} className="animate-spin" />
          {t('sending', { pct })}
        </p>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label={t('sending', { pct })}
          className="h-3 w-full overflow-hidden rounded-full bg-panel"
        >
          <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
        </div>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4" aria-live="polite">
      {failed && online ? (
        <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
          {entry.lastError === 'server' ? t('serverError') : t('networkError')}
        </p>
      ) : null}
      <p className="text-lg">{t('queuedHint')}</p>
      <Button variant="secondary" onClick={() => void retryNow()}>
        {t('tryAgainNow')}
      </Button>
    </section>
  );
}
