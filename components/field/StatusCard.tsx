'use client';

import { Check, Info, OctagonAlert } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { CaptureStatus } from '@/lib/client/status-poll';

type Props = {
  status: Pick<CaptureStatus, 'publicId' | 'reviewStatus' | 'rejectReason' | 'capturedAt' | 'pages' | 'rescanUrl'>;
  /** Called when the person taps Scan again (before the link is followed). */
  onScanAgain?: () => void | Promise<void>;
};

const BOX = {
  info: 'border-info bg-info-bg text-info',
  ok: 'border-ok bg-ok-bg text-ok',
  bad: 'border-bad bg-bad-bg text-bad',
} as const;

/**
 * F9: In review (info), Approved (ok), Rejected (bad, with the reason and a way to scan again).
 * Receipt number, capture time and page count only: no order data, no names (T-01-60).
 */
export function StatusCard({ status, onScanAgain }: Props) {
  const t = useTranslations('status');
  const format = useFormatter();
  const kind = status.reviewStatus === 'APPROVED' ? 'ok' : status.reviewStatus === 'REJECTED' ? 'bad' : 'info';
  const Icon = kind === 'ok' ? Check : kind === 'bad' ? OctagonAlert : Info;
  const reason = status.rejectReason?.trim() || '';

  return (
    <section aria-live="polite" className="flex flex-col gap-4">
      <div
        data-testid="status-card"
        data-status={kind}
        className={`rounded-lg border-2 p-4 ${BOX[kind]}`}
        role={kind === 'bad' ? 'alert' : 'status'}
      >
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Icon aria-hidden="true" size={28} className="shrink-0" />
          {kind === 'ok' ? t('approvedHeading') : kind === 'bad' ? t('rejectedHeading') : t('inReviewHeading')}
        </h1>
        <p className="mt-2 text-lg text-ink">
          {kind === 'ok'
            ? t('approved')
            : kind === 'bad'
              ? t('rejectedBody', { reason: reason || '-' })
              : t('inReview')}
        </p>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-lg">
        <dt className="text-ink-muted">{t('receiptLabel')}</dt>
        <dd data-testid="status-receipt" className="font-mono font-semibold select-all">
          {status.publicId}
        </dd>
        <dt className="text-ink-muted">{t('capturedLabel')}</dt>
        <dd>{format.dateTime(new Date(status.capturedAt), { dateStyle: 'medium', timeStyle: 'short' })}</dd>
        <dt className="text-ink-muted">{t('pagesLabel')}</dt>
        <dd>{t('pagesValue', { n: status.pages.length })}</dd>
      </dl>

      {kind === 'bad' && status.rescanUrl ? (
        // A plain link: the capture page is a separate route that reads the moment from the query.
        <a
          href={status.rescanUrl}
          onClick={(e) => {
            if (!onScanAgain || !status.rescanUrl) return;
            // Finish the bookkeeping (the capture is no longer waiting for the person) before leaving.
            e.preventDefault();
            const target = status.rescanUrl;
            void Promise.resolve(onScanAgain())
              .catch(() => undefined)
              .finally(() => window.location.assign(target));
          }}
          className="inline-flex min-h-14 w-full items-center justify-center rounded-lg border-2 border-accent bg-accent px-4 text-lg font-semibold text-on-accent"
        >
          {t('scanAgain')}
        </a>
      ) : null}
    </section>
  );
}
