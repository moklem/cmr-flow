'use client';

import { useTranslations, useLocale } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Breadcrumbs, type CrumbStep } from '@/components/field/Breadcrumbs';
import { DoneStep } from '@/components/field/DoneStep';
import { FieldHeader } from '@/components/field/FieldHeader';
import { LanguageNameStep } from '@/components/field/LanguageNameStep';
import { MOMENTS, MomentStep, type Moment } from '@/components/field/MomentStep';
import { OfflineBanner } from '@/components/field/OfflineBanner';
import { PagesStep } from '@/components/field/PagesStep';
import { UploadStatus } from '@/components/field/UploadStatus';
import { useOnline, useQueue } from '@/components/field/useQueue';
import {
  getActorName,
  getDeviceId,
  narrowLocale,
  newCaptureKey,
  setActorName,
  subscribeActorName,
} from '@/lib/client/device';
import { useRouteToken } from '@/lib/client/capture-token';
import { getStoredContact, syncContact } from '@/lib/client/contact';
import { discardCapture, drain, enqueueCapture, markSeen } from '@/lib/client/queue';
import type { AttestationClaim, PageItem, StoredPage } from '@/lib/client/types';

type LinkState = 'checking' | 'ok' | 'invalid';
type Step = 'language' | 'moment' | 'pages';

async function toStoredPage(item: PageItem): Promise<StoredPage> {
  // Hash the exact bytes that are stored and later uploaded: the server compares them.
  const buffer = await item.file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const sha256 = Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('');
  return { buffer, mime: item.file.type || 'image/jpeg', name: item.file.name, sha256 };
}

function asMoment(value: string | null): Moment {
  return (MOMENTS as readonly string[]).includes(value ?? '') ? (value as Moment) : 'delivery_pod';
}

/**
 * Arrival mode (SPEC 24.12): the page is the one of an arrival (/a/<token>), the token is an arrival
 * token, the workflow is always the signed delivery document and there is no step to choose it. The
 * order comes from the arrival on the server, not from the phone. `initialFile` is the photo the
 * driver already took with the button of the arrival page.
 */
export type ArrivalMode = { initialFile: File | null; onInitialFileUsed: () => void };

export function CaptureShell({ arrival }: { arrival?: ArrivalMode } = {}) {
  const t = useTranslations('field');
  const locale = useLocale();
  // From the browser location, not from router state: a cached shell may belong to another token (NFR-03).
  const token = useRouteToken();
  const search = useSearchParams();
  const queue = useQueue();
  const online = useOnline();

  // null on the server and before hydration: render nothing step-specific until the stored name is known.
  const storedName = useSyncExternalStore(subscribeActorName, getActorName, () => null);
  const [stepOverride, setStepOverride] = useState<Step | null>(null);
  const [moment, setMoment] = useState<Moment>(() => (arrival ? 'delivery_pod' : asMoment(search.get('moment'))));
  // An arrival was already checked by its own page, so there is nothing to wait for here.
  const [linkState, setLinkState] = useState<LinkState>(arrival ? 'ok' : 'checking');
  const [pages, setPages] = useState<PageItem[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitFailed, setSubmitFailed] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [pagesPhase, setPagesPhase] = useState<'photo' | 'send'>('photo');
  const [leaveCheckSignal, setLeaveCheckSignal] = useState(0);
  const onPhase = useCallback((phase: 'photo' | 'send') => setPagesPhase(phase), []);

  const orderRef = arrival ? undefined : search.get('order')?.trim().slice(0, 80) || undefined;
  const mockScenario = search.get('mock')?.trim().slice(0, 80) || undefined;

  useEffect(() => {
    if (arrival || !token) return;
    let cancelled = false;
    fetch(`/api/internal/capture-links/${encodeURIComponent(token)}`)
      .then((res) => {
        if (!cancelled) setLinkState(res.ok ? 'ok' : 'invalid');
      })
      .catch(() => {
        // Offline at open time: let the user continue; the upload itself reports the real state.
        if (!cancelled) setLinkState('ok');
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- arrival mode never changes during a visit
  }, [token]);

  // A contact that could not be sent yet (offline, server hiccup) is retried when the page opens,
  // when the signal returns and when the app comes back to the front (SPEC 24.8). It is never lost.
  useEffect(() => {
    const retry = () => {
      const c = getStoredContact();
      if (c && !c.synced) void syncContact();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') retry();
    };
    retry();
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // Reopening the page after a capture was sent in the background: show its receipt once.
  if (activeKey === null && stepOverride === null && pages.length === 0) {
    // A capture saved by an app version without the driver confirmation is never sent and never
    // lost silently: it is shown with Take photos again / Discard (SPEC 24.5).
    const unseen = queue.entries.find(
      (e) => (e.status === 'SENT' && !e.seen) || (e.status === 'REJECTED' && e.rejectCode === 'ATTESTATION_MISSING'),
    );
    if (unseen) setActiveKey(unseen.captureKey);
  }
  const active = activeKey ? queue.entries.find((e) => e.captureKey === activeKey) : undefined;

  // A sent capture shows its receipt once: mark it seen as soon as the done screen is on screen.
  const sentKey = active && active.status === 'SENT' && active.result ? active.captureKey : null;
  useEffect(() => {
    if (sentKey) void markSeen(sentKey);
  }, [sentKey]);

  function updatePages(updater: React.SetStateAction<PageItem[]>) {
    setSubmitFailed(false);
    setPages(updater);
  }

  async function submit(attestation: AttestationClaim) {
    if (!token || pages.length === 0 || submitting) return;
    setSubmitting(true);
    setSubmitFailed(false);
    try {
      const stored: StoredPage[] = [];
      for (const item of pages) stored.push(await toStoredPage(item));
      // Page numbers are taken at send time, so reordering and removing pages cannot make them stale.
      const qualityOverrides = pages.flatMap((item, i) =>
        item.findings.map((f) => ({ page: i + 1, reason: f.reason, metric: f.metric })),
      );
      const captureKey = newCaptureKey();
      await enqueueCapture({
        captureKey,
        pages: stored,
        meta: {
          captureToken: token,
          moment,
          actorName: storedName || t('defaultName'),
          deviceId: getDeviceId(),
          locale: narrowLocale(locale),
          qualityOverrides,
          orderHint: orderRef,
          mockScenario,
          attestation,
        },
      });
      for (const item of pages) URL.revokeObjectURL(item.url);
      setPages([]);
      setActiveKey(captureKey);
      void drain();
    } catch {
      setSubmitFailed(true);
    } finally {
      setSubmitting(false);
    }
  }

  // A 100dvh column (h-screen fallback for Chrome < 108): the screens fill it and never scroll (SPEC 24.6).
  const shellClass = 'mx-auto flex h-screen w-full max-w-[480px] flex-col overflow-hidden px-4 supports-[height:100dvh]:h-dvh';

  // token is undefined until the location has been read (server render and hydration): nothing step-specific yet.
  if (storedName === null || token === undefined) {
    return (
      <main className={shellClass}>
        <FieldHeader />
      </main>
    );
  }

  const banner = (
    <div className="shrink-0">
      <OfflineBanner entries={queue.entries} online={online} />
    </div>
  );
  const storageWarning =
    queue.loaded && queue.mode === 'memory' ? (
      <p role="status" className="mb-2 shrink-0 rounded-lg bg-warn-bg p-3 text-lg text-warn">
        {t('storageUnavailable')}
      </p>
    ) : null;

  if (linkState === 'invalid' && !active) {
    return (
      <main className={shellClass}>
        <FieldHeader />
        <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
          {t('linkInvalid')}
        </p>
      </main>
    );
  }

  if (active && active.status === 'SENT' && active.result) {
    // FR-B-16/18: acknowledged by the server, the receipt appears at once. The driver neither
    // waits for the extraction nor sees its result; the office checks the document (SPEC 24.4).
    const sent = active;
    const result = sent.result!;
    return (
      <main className={shellClass}>
        <FieldHeader />
        {banner}
        {storageWarning}
        <DoneStep
          publicId={result.publicId}
          viewUrl={result.viewUrl}
          statusToken={result.statusToken}
          onScanNext={() => {
            void markSeen(sent.captureKey);
            setActiveKey(null);
            setStepOverride(arrival ? 'pages' : 'moment');
          }}
        />
      </main>
    );
  }

  if (active) {
    return (
      <main className={shellClass}>
        <FieldHeader />
        {banner}
        {storageWarning}
        <UploadStatus
          entry={active}
          progress={queue.progress[active.captureKey] ?? 0}
          online={online}
          onNewPhotos={() => {
            void discardCapture(active.captureKey);
            setActiveKey(null);
            setStepOverride('pages');
          }}
          onDiscard={() => {
            void discardCapture(active.captureKey);
            setActiveKey(null);
            setStepOverride(arrival ? 'pages' : 'moment');
          }}
        />
      </main>
    );
  }

  const step: Step = stepOverride ?? (storedName === '' ? 'language' : arrival ? 'pages' : 'moment');
  const crumbCurrent: CrumbStep = step === 'language' ? 'name' : step === 'moment' ? 'moment' : pagesPhase;

  return (
    <main className={shellClass}>
      <FieldHeader
        onChangeName={() => setStepOverride('language')}
        crumbs={
          <Breadcrumbs
            current={crumbCurrent}
            canGoSend={pages.length > 0}
            skipMoment={Boolean(arrival)}
            onGo={(target) => {
              if (target === 'name') setStepOverride('language');
              else if (target === 'moment') setStepOverride('moment');
              else setLeaveCheckSignal((n) => n + 1);
            }}
          />
        }
      />
      {banner}
      {storageWarning}
      {step === 'language' ? (
        <LanguageNameStep
          initialName={storedName}
          onDone={(name) => {
            setActorName(name);
            setStepOverride(arrival ? 'pages' : 'moment');
          }}
        />
      ) : null}
      {step === 'moment' ? (
        <MomentStep
          value={moment}
          onChange={setMoment}
          onNext={() => setStepOverride('pages')}
          orderRef={orderRef}
        />
      ) : null}
      {step === 'pages' ? (
        <PagesStep
          pages={pages}
          setPages={updatePages}
          moment={moment}
          onSend={(attestation) => void submit(attestation)}
          sending={submitting}
          errorKey={submitFailed ? 'sendPrepFailed' : undefined}
          linkReady={linkState !== 'checking'}
          onPhase={onPhase}
          leaveCheckSignal={leaveCheckSignal}
          initialFile={arrival?.initialFile}
          onInitialFileUsed={arrival?.onInitialFileUsed}
        />
      ) : null}
    </main>
  );
}
