'use client';

import Link from 'next/link';
import { useTranslations, useLocale } from 'next-intl';
import { useParams, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FieldHeader } from '@/components/field/FieldHeader';
import { LanguageNameStep } from '@/components/field/LanguageNameStep';
import { MOMENTS, MomentStep, type Moment } from '@/components/field/MomentStep';
import { PagesStep } from '@/components/field/PagesStep';
import {
  getActorName,
  getDeviceId,
  newCaptureKey,
  setActorName,
  subscribeActorName,
} from '@/lib/client/device';
import type { PageItem } from '@/lib/client/types';

type LinkState = 'checking' | 'ok' | 'invalid';
type Step = 'language' | 'moment' | 'pages';
type SendState =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'error'; message: 'networkError' | 'serverError' | 'uploadRejected' | 'linkInvalid' }
  | { kind: 'sent'; publicId: string; viewUrl: string };

const STEP_NUMBER: Record<Step, number> = { language: 1, moment: 2, pages: 3 };

async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('');
}

function narrowLocale(l: string): 'en' | 'de' | 'nl' | 'pl' {
  return l === 'de' || l === 'nl' || l === 'pl' ? l : 'en';
}

function asMoment(value: string | null): Moment {
  return (MOMENTS as readonly string[]).includes(value ?? '') ? (value as Moment) : 'delivery_pod';
}

export function CaptureShell() {
  const t = useTranslations('field');
  const locale = useLocale();
  const { token } = useParams<{ token: string }>();
  const search = useSearchParams();

  // null on the server and before hydration: render nothing step-specific until the stored name is known.
  const storedName = useSyncExternalStore(
    subscribeActorName,
    getActorName,
    () => null,
  );
  const [stepOverride, setStepOverride] = useState<Step | null>(null);
  const [moment, setMoment] = useState<Moment>(() => asMoment(search.get('moment')));
  const [linkState, setLinkState] = useState<LinkState>('checking');
  const [pages, setPages] = useState<PageItem[]>([]);
  const [send, setSend] = useState<SendState>({ kind: 'idle' });
  // One captureKey per attempt set: a retry after a lost response must not create a second record.
  const captureKeyRef = useRef<string | null>(null);

  const orderRef = search.get('order')?.trim().slice(0, 80) || undefined;
  const mockScenario = search.get('mock')?.trim().slice(0, 80) || undefined;

  useEffect(() => {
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
  }, [token]);

  // Any change to the pages makes the previous captureKey stale.
  function updatePages(updater: React.SetStateAction<PageItem[]>) {
    captureKeyRef.current = null;
    setSend((s) => (s.kind === 'error' ? { kind: 'idle' } : s));
    setPages(updater);
  }

  async function submit() {
    if (pages.length === 0 || send.kind === 'sending') return;
    setSend({ kind: 'sending' });
    captureKeyRef.current ??= newCaptureKey();
    try {
      const form = new FormData();
      form.set('captureKey', captureKeyRef.current);
      form.set('captureToken', token);
      form.set('moment', moment);
      form.set('actorName', storedName || t('defaultName'));
      form.set('deviceId', getDeviceId());
      form.set('locale', narrowLocale(locale));
      // Page numbers are taken at send time, so reordering and removing pages cannot make them stale.
      const overrides = pages.flatMap((item, i) =>
        item.findings.map((f) => ({ page: i + 1, reason: f.reason, metric: f.metric })),
      );
      form.set('qualityOverrides', JSON.stringify(overrides));
      if (orderRef) form.set('orderHint', orderRef);
      if (mockScenario) form.set('mockScenario', mockScenario);
      for (const item of pages) {
        form.append('pageSha256', await sha256Hex(item.file));
        form.append('pages', item.file, item.file.name);
      }
      const res = await fetch('/api/internal/captures', { method: 'POST', body: form });
      if (res.status === 200 || res.status === 201) {
        const body = (await res.json()) as { publicId: string; viewUrl: string };
        setSend({ kind: 'sent', publicId: body.publicId, viewUrl: body.viewUrl });
        return;
      }
      if (res.status === 404) setSend({ kind: 'error', message: 'linkInvalid' });
      else if (res.status >= 500) setSend({ kind: 'error', message: 'serverError' });
      else setSend({ kind: 'error', message: 'uploadRejected' });
    } catch {
      setSend({ kind: 'error', message: 'networkError' });
    }
  }

  const shellClass = 'mx-auto w-full max-w-[480px] px-4 pb-8';

  if (storedName === null) {
    return (
      <main className={shellClass}>
        <FieldHeader />
      </main>
    );
  }

  if (linkState === 'invalid') {
    return (
      <main className={shellClass}>
        <FieldHeader />
        <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
          {t('linkInvalid')}
        </p>
      </main>
    );
  }

  if (send.kind === 'sent') {
    return (
      <main className={shellClass}>
        <FieldHeader />
        <h1 className="mt-4 text-2xl font-semibold" aria-live="polite">
          {t('sentHeading')}
        </h1>
        <p className="mt-6 text-base text-ink-muted">{t('receiptLabel')}</p>
        <p className="font-mono text-[32px] leading-tight font-semibold tracking-[0.04em] select-all">
          {send.publicId}
        </p>
        <p className="mt-4 text-lg">{t('receiptBody')}</p>
        <div className="mt-8">
          <Link
            href={send.viewUrl}
            className="inline-flex min-h-12 w-full items-center justify-center rounded-lg border-2 border-ink px-4 text-lg font-semibold underline"
          >
            {t('checkRecord')}
          </Link>
        </div>
      </main>
    );
  }

  const step: Step = stepOverride ?? (storedName === '' ? 'language' : 'moment');

  return (
    <main className={shellClass}>
      <FieldHeader onChangeName={() => setStepOverride('language')} />
      <p className="mb-4 text-base text-ink-muted">{t('stepOf', { n: STEP_NUMBER[step] })}</p>
      {step === 'language' ? (
        <LanguageNameStep
          initialName={storedName}
          onDone={(name) => {
            setActorName(name);
            setStepOverride('moment');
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
          onSend={() => void submit()}
          sending={send.kind === 'sending'}
          errorKey={send.kind === 'error' ? send.message : undefined}
          linkReady={linkState !== 'checking'}
        />
      ) : null}
    </main>
  );
}
