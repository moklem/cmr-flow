'use client';

import { LoaderCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { FieldScreen } from '@/components/field/FieldScreen';
import { Button } from '@/components/ui/Button';
import { retryNow } from '@/lib/client/queue';
import type { QueueEntry } from '@/lib/client/types';

type Props = {
  entry: QueueEntry;
  /** 0..1 of the request in flight. */
  progress: number;
  online: boolean;
  onNewPhotos: () => void;
  onDiscard: () => void;
};

const LIVE = { 'aria-live': 'polite' } as const;

/** F4: uploading, queued and error states. After the server acknowledged, DoneStep takes over. */
export function UploadStatus({ entry, progress, online, onNewPhotos, onDiscard }: Props) {
  const t = useTranslations('field');

  if (entry.status === 'REJECTED' && entry.rejectCode === 'ATTESTATION_MISSING') {
    return (
      <FieldScreen
        bodyProps={LIVE}
        secondary={
          <Button variant="secondary" onClick={onDiscard}>
            {t('discardCapture')}
          </Button>
        }
        primary={<Button onClick={onNewPhotos}>{t('newPhotos')}</Button>}
      >
        <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
          {t('attestationMissing')}
        </p>
      </FieldScreen>
    );
  }

  if (entry.status === 'REJECTED') {
    return (
      <FieldScreen bodyProps={LIVE} primary={<Button onClick={onNewPhotos}>{t('newPhotos')}</Button>}>
        <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
          {entry.rejectCode === 'CAPTURE_LINK_INVALID' ? t('linkInvalid') : t('uploadRejected')}
        </p>
      </FieldScreen>
    );
  }

  const failed = entry.attempts > 0 && entry.status === 'QUEUED' && entry.lastError;
  const waiting = entry.status === 'QUEUED' && (!online || entry.attempts > 0);

  if (!waiting && !failed) {
    const pct = Math.round(progress * 100);
    return (
      <FieldScreen bodyProps={LIVE}>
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
      </FieldScreen>
    );
  }

  return (
    <FieldScreen
      bodyProps={LIVE}
      primary={<Button onClick={() => void retryNow()}>{t('tryAgainNow')}</Button>}
    >
      {failed && online ? (
        <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
          {entry.lastError === 'server' ? t('serverError') : t('networkError')}
        </p>
      ) : null}
      <p className="text-lg">{t('queuedHint')}</p>
    </FieldScreen>
  );
}
