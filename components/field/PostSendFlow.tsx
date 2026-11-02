'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { ConfirmStep } from '@/components/field/ConfirmStep';
import { DoneStep } from '@/components/field/DoneStep';
import { FieldHeader } from '@/components/field/FieldHeader';
import { PodHint } from '@/components/field/PodHint';
import { ProcessingStep } from '@/components/field/ProcessingStep';
import { StatusCard } from '@/components/field/StatusCard';
import { clearDraft, loadDraft, saveDraft, type ConfirmDraft } from '@/lib/client/confirm-draft';
import { getActorName, getDeviceId, narrowLocale } from '@/lib/client/device';
import { markSeen } from '@/lib/client/queue';
import { fetchStatus, pollStatus, type CaptureStatus } from '@/lib/client/status-poll';
import type { QueueEntry } from '@/lib/client/types';

type Props = {
  /** A SENT queue entry with a result (statusToken, publicId, viewUrl). */
  entry: QueueEntry;
  /** Offline banner, storage warning: whatever the shell shows above every screen. */
  top: ReactNode;
  /** Done: back to the moment step, keeping name and language. */
  onScanNext: () => void;
  /** NOT_A_CMR, rejection, Retake photo: new photos for the same moment. */
  onScanAgain: () => void;
};

/**
 * Everything after the upload was acknowledged: processing (F5), confirm (F6), the blocking POD
 * hint (F7) and done (F8). The screen follows the server's status document, not local guesses, so
 * a reload (or reopening the app later) lands on the right screen again.
 */
export function PostSendFlow({ entry, top, onScanNext, onScanAgain }: Props) {
  const t = useTranslations('field');
  const locale = useLocale();
  const result = entry.result;
  const statusToken = result?.statusToken ?? '';

  const [status, setStatus] = useState<CaptureStatus | null>(null);
  const [draft, setDraft] = useState<ConfirmDraft>(() => loadDraft(statusToken));
  const [showPodHint, setShowPodHint] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<'confirmError' | null>(null);

  useEffect(() => {
    if (!statusToken) return;
    const ctrl = new AbortController();
    void pollStatus(statusToken, setStatus, { signal: ctrl.signal });
    return () => ctrl.abort();
  }, [statusToken]);

  const done = status?.confirmed === true;
  useEffect(() => {
    if (done) {
      clearDraft(statusToken);
      void markSeen(entry.captureKey);
    }
  }, [done, statusToken, entry.captureKey]);

  if (!result) return null;

  function updateDraft(next: ConfirmDraft) {
    setDraft(next);
    saveDraft(statusToken, next);
  }

  async function submit(next: ConfirmDraft) {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/internal/captures/${encodeURIComponent(statusToken)}/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(30_000) : undefined,
        body: JSON.stringify({
          edits: Object.entries(next.edits).map(([path, value]) => ({ path, value })),
          podAssertion: next.podAssertion,
          box24Acknowledged: next.box24Acknowledged,
          actor: {
            name: getActorName() || t('defaultName'),
            deviceId: getDeviceId(),
            locale: narrowLocale(locale),
          },
        }),
      });
      if (res.ok) {
        setStatus((await res.json()) as CaptureStatus);
        setShowPodHint(false);
      } else {
        const code = ((await res.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code;
        if (res.status === 409 && code === 'ALREADY_CONFIRMED') {
          // Someone (this phone, a lost response) confirmed already: show what the server says.
          const fresh = await fetchStatus(statusToken);
          if (fresh.kind === 'ok') setStatus(fresh.status);
        } else {
          setError('confirmError');
        }
      }
    } catch {
      setError('confirmError');
    } finally {
      setSubmitting(false);
    }
  }

  const header = <FieldHeader />;

  // --- done ---
  if (status?.confirmed) {
    return (
      <main className="mx-auto w-full max-w-[480px] px-4 pb-8">
        <DoneStep
          publicId={status.publicId}
          viewUrl={status.viewUrl ?? result.viewUrl}
          statusToken={statusToken}
          onScanNext={onScanNext}
        />
      </main>
    );
  }

  const shell = (children: ReactNode) => (
    <main className="mx-auto w-full max-w-[480px] px-4 pb-8">
      {header}
      {top}
      {children}
    </main>
  );

  // --- the office already rejected it before the phone confirmed ---
  if (status?.reviewStatus === 'REJECTED') {
    return shell(
      <div className="flex flex-col gap-4">
        <StatusCard
          status={status}
          onScanAgain={() => markSeen(entry.captureKey)}
        />
      </div>,
    );
  }

  const notACmr = status?.flags.some((f) => f.code === 'NOT_A_CMR') === true;
  if (!status || status.pipelineState !== 'DONE' || notACmr) {
    const outcome = status?.pipelineState === 'FAILED' ? 'failed' : status && notACmr ? 'notACmr' : 'working';
    return shell(
      <ProcessingStep
        outcome={outcome}
        pipelineState={status?.pipelineState ?? null}
        publicId={result.publicId}
        statusToken={statusToken}
        onScanAgain={outcome === 'failed' ? onScanNext : onScanAgain}
      />,
    );
  }

  // --- the person has to look at it ---
  const delivery = status.moment === 'delivery_pod';
  const noSignature =
    status.keyFields !== null &&
    status.keyFields.box24Signature.value !== true &&
    status.keyFields.box24Stamp.value !== true;
  const needsPodHint = delivery && ((noSignature && !draft.podHintDone) || showPodHint);

  if (needsPodHint) {
    return shell(
      <PodHint
        busy={submitting}
        error={error}
        onRetake={onScanAgain}
        onPresent={() => {
          updateDraft({ ...draft, podAssertion: 'present', box24Acknowledged: true, podHintDone: true });
          setShowPodHint(false);
          setError(null);
        }}
        onNotSigned={() => {
          // Nothing more to check on the page: send the statement together with the edits so far.
          const next: ConfirmDraft = { ...draft, podAssertion: 'not_signed', box24Acknowledged: false, podHintDone: true };
          updateDraft(next);
          void submit(next);
        }}
      />,
    );
  }

  return shell(
    <ConfirmStep
      status={status}
      draft={draft}
      onDraft={updateDraft}
      submitting={submitting}
      error={error}
      onConfirm={() => void submit(draft)}
      onNotSigned={() => {
        setError(null);
        setShowPodHint(true);
      }}
    />,
  );
}
