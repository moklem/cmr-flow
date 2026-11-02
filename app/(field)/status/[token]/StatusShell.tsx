'use client';

import { useTranslations } from 'next-intl';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { FieldHeader } from '@/components/field/FieldHeader';
import { StatusCard } from '@/components/field/StatusCard';
import { markSeenByStatusToken } from '@/lib/client/queue';
import { isDecided, pollStatus, type CaptureStatus } from '@/lib/client/status-poll';

/** F9: the driver's status page. Polls until the office decided; shows no order data. */
export function StatusShell() {
  const t = useTranslations('status');
  const { token } = useParams<{ token: string }>();
  const [status, setStatus] = useState<CaptureStatus | null>(null);
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    void pollStatus(token, setStatus, {
      signal: ctrl.signal,
      intervalMs: 5000,
      stopWhen: isDecided,
      onInvalid: () => setInvalid(true),
    });
    return () => ctrl.abort();
  }, [token]);

  return (
    <main className="mx-auto w-full max-w-[480px] px-4 pb-8">
      <FieldHeader />
      {invalid ? (
        <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
          {t('invalid')}
        </p>
      ) : status ? (
        <StatusCard status={status} onScanAgain={() => markSeenByStatusToken(token)} />
      ) : (
        <p role="status" className="text-lg text-ink-muted">
          {t('loading')}
        </p>
      )}
    </main>
  );
}
