'use client';

import { WifiOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { QueueEntry } from '@/lib/client/types';

type Props = { entries: QueueEntry[]; online: boolean };

/**
 * Sticky Info banner. Visible while captures wait: offline, or after a failed attempt. It stays
 * hidden during a first, healthy upload so that "Waiting for signal" is never shown for no reason.
 */
export function OfflineBanner({ entries, online }: Props) {
  const t = useTranslations('field');
  const pending = entries.filter((e) => e.status === 'QUEUED' || e.status === 'SENDING');
  const waiting = pending.length > 0 && (!online || pending.some((e) => e.attempts > 0));
  if (!waiting) return null;
  return (
    <div
      role="status"
      className="sticky top-0 z-10 -mx-4 mb-4 flex items-start gap-2 bg-info-bg px-4 py-3 text-lg text-info"
    >
      <WifiOff aria-hidden="true" size={24} className="mt-0.5 shrink-0" />
      <p>{t('queuedBanner', { n: pending.length })}</p>
    </div>
  );
}
