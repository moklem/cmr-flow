'use client';

import { CircleCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FlagChip } from '@/components/office/FlagChip';
import { Chip } from '@/components/ui/Chip';
import { RejectDialog } from '@/components/office/RejectDialog';
import { StatusChip, type ReviewStatusName } from '@/components/office/StatusChip';

type Props = {
  id: string;
  publicId: string;
  status: ReviewStatusName;
  flagCodes: string[];
  /** A block-severity flag is open: approving is disabled until it is resolved. */
  blocked: boolean;
  /** Read, but the person at the phone has not confirmed yet (lib/cmr/awaiting.ts). */
  awaitingPhone?: boolean;
};

async function post(url: string, body: unknown): Promise<{ ok: boolean; status: number }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, status: res.status };
}

/** Header of the record page (UI-SPEC O3): receipt, status, flags, Approve and Reject. */
export function RecordHeader({ id, publicId, status, flagCodes, blocked, awaitingPhone = false }: Props) {
  const t = useTranslations('office.record');
  const router = useRouter();
  const [rejectOpen, setRejectOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const undecidable = status === 'PROCESSING' || status === 'NONE';
  const approveDisabled = busy || blocked || undecidable || status === 'APPROVED';
  const base = `/api/internal/office/cmrs/${encodeURIComponent(id)}`;

  async function approve() {
    setBusy(true);
    setError(null);
    try {
      const r = await post(`${base}/approve`, {});
      if (r.ok) {
        setToast(t('approved'));
        router.refresh();
      } else {
        setError(r.status === 422 ? t('approveBlocked') : r.status === 409 ? t('notReviewable') : t('actionFailed'));
      }
    } catch {
      setError(t('actionFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function reject(reason: string): Promise<string | null> {
    try {
      const r = await post(`${base}/reject`, { reason });
      if (!r.ok) return r.status === 409 ? t('notReviewable') : t('actionFailed');
      setRejectOpen(false);
      setToast(t('rejected'));
      router.refresh();
      return null;
    } catch {
      return t('actionFailed');
    }
  }

  return (
    <header className="mb-8 border-b border-line-soft pb-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-mono text-2xl font-semibold tracking-wide select-all" data-testid="record-title">
            {publicId}
          </h1>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <StatusChip status={status} />
            {awaitingPhone && (
              <span data-testid="awaiting-phone">
                <Chip tone="info">{t('awaitingPhone')}</Chip>
              </span>
            )}
            {flagCodes.map((c) => (
              <FlagChip key={c} code={c} />
            ))}
          </div>
          {awaitingPhone && (
            <p className="mt-2 max-w-prose text-base text-ink-muted">{t('awaitingPhoneHelp')}</p>
          )}
        </div>
        <div className="flex flex-col items-end gap-2">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={approve}
              disabled={approveDisabled}
              aria-describedby={blocked ? 'approve-help' : undefined}
              className="min-h-12 rounded-lg border-2 border-accent bg-accent px-6 text-lg font-semibold text-on-accent hover:bg-accent-strong disabled:opacity-60"
            >
              {busy ? t('approving') : t('approve')}
            </button>
            <button
              type="button"
              onClick={() => setRejectOpen(true)}
              disabled={busy || undecidable}
              className="min-h-12 rounded-lg border-2 border-bad bg-surface px-6 text-lg font-semibold text-bad disabled:opacity-60"
            >
              {t('reject')}
            </button>
          </div>
          {blocked && (
            <p id="approve-help" className="text-base text-ink-muted">
              {t('approveBlocked')}
            </p>
          )}
        </div>
      </div>
      <div aria-live="polite" role="status" className="mt-4 min-h-6">
        {toast && (
          <p className="inline-flex items-center gap-2 rounded-lg bg-ok-bg px-3 py-2 text-base font-semibold text-ok" data-testid="toast">
            <CircleCheck aria-hidden="true" size={20} />
            {toast}
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-base font-semibold text-bad">
          {error}
        </p>
      )}
      <RejectDialog open={rejectOpen} onClose={() => setRejectOpen(false)} onConfirm={reject} />
    </header>
  );
}
