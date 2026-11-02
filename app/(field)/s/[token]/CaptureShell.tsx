'use client';

import { Camera, LoaderCircle, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';

const MAX_PAGES = 4;
const NAME_KEY = 'cmr.actorName';
const DEVICE_KEY = 'cmr.deviceId';

type LinkState = 'checking' | 'ok' | 'invalid';
type SendState =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'error'; message: 'networkError' | 'serverError' | 'uploadRejected' | 'linkInvalid' }
  | { kind: 'sent'; publicId: string; viewUrl: string };

/** randomUUID needs a secure context; fall back to getRandomValues so old browsers still work. */
function uuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function readStored(key: string, make: () => string): string {
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const value = make();
    localStorage.setItem(key, value);
    return value;
  } catch {
    return make();
  }
}

async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('');
}

function narrowLocale(l: string): 'en' | 'de' | 'nl' | 'pl' {
  return l === 'de' || l === 'nl' || l === 'pl' ? l : 'en';
}

export function CaptureShell() {
  const t = useTranslations('field');
  const tc = useTranslations('common');
  const locale = useLocale();
  const { token } = useParams<{ token: string }>();

  const [linkState, setLinkState] = useState<LinkState>('checking');
  const [pages, setPages] = useState<File[]>([]);
  const [send, setSend] = useState<SendState>({ kind: 'idle' });
  const inputRef = useRef<HTMLInputElement>(null);
  // One captureKey per attempt set: a retry after a lost response must not create a second record.
  const captureKeyRef = useRef<string | null>(null);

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

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    captureKeyRef.current = null;
    setSend({ kind: 'idle' });
    setPages((prev) => (prev.length >= MAX_PAGES ? prev : [...prev, file]));
  }

  function removePage(index: number) {
    captureKeyRef.current = null;
    setPages((prev) => prev.filter((_, i) => i !== index));
  }

  async function submit() {
    if (pages.length === 0 || send.kind === 'sending') return;
    setSend({ kind: 'sending' });
    captureKeyRef.current ??= uuid();
    try {
      const form = new FormData();
      form.set('captureKey', captureKeyRef.current);
      form.set('captureToken', token);
      form.set('moment', 'delivery_pod');
      form.set('actorName', readStored(NAME_KEY, () => t('defaultName')));
      form.set('deviceId', readStored(DEVICE_KEY, uuid));
      form.set('locale', narrowLocale(locale));
      form.set('qualityOverrides', '[]');
      for (const file of pages) {
        form.append('pageSha256', await sha256Hex(file));
        form.append('pages', file, file.name);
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

  const header = (
    <header className="py-4">
      <p className="text-2xl font-semibold">{tc('appName')}</p>
    </header>
  );

  if (linkState === 'invalid') {
    return (
      <main className="mx-auto w-full max-w-[480px] px-4">
        {header}
        <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
          {t('linkInvalid')}
        </p>
      </main>
    );
  }

  if (send.kind === 'sent') {
    return (
      <main className="mx-auto w-full max-w-[480px] px-4 pt-8">
        <h1 className="text-2xl font-semibold" aria-live="polite">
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

  const sending = send.kind === 'sending';

  return (
    <main className="mx-auto w-full max-w-[480px] px-4 pb-8">
      {header}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={onPick}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
      />

      {pages.length === 0 ? (
        <section className="flex flex-col gap-6">
          <div>
            <h1 className="text-2xl font-semibold">{t('emptyHeading')}</h1>
            <p className="mt-2 text-lg">{t('emptyBody')}</p>
          </div>
          <Button onClick={() => inputRef.current?.click()} disabled={linkState === 'checking'}>
            <Camera aria-hidden="true" size={24} />
            {t('takePhoto')}
          </Button>
        </section>
      ) : (
        <section className="flex flex-col gap-6">
          <ul className="flex flex-col gap-2">
            {pages.map((file, i) => (
              <li
                key={`${file.name}-${file.lastModified}-${i}`}
                className="flex min-h-12 items-center justify-between gap-2 rounded-lg bg-panel px-4 py-2"
              >
                <span className="text-lg">{t('pageOf', { n: i + 1, total: pages.length })}</span>
                <button
                  type="button"
                  onClick={() => removePage(i)}
                  disabled={sending}
                  aria-label={t('removePage', { n: i + 1 })}
                  className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border-2 border-bad text-bad"
                >
                  <Trash2 aria-hidden="true" size={24} />
                </button>
              </li>
            ))}
          </ul>

          <div className="flex flex-col gap-2">
            <Button
              variant="secondary"
              onClick={() => inputRef.current?.click()}
              disabled={pages.length >= MAX_PAGES || sending}
            >
              <Camera aria-hidden="true" size={24} />
              {t('addPage')}
            </Button>
            {pages.length >= MAX_PAGES ? <p className="text-base text-ink-muted">{t('maxPages')}</p> : null}
          </div>

          {send.kind === 'error' ? (
            <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
              {t(send.message)}
            </p>
          ) : null}

          <Button onClick={submit} disabled={sending}>
            {sending ? <LoaderCircle aria-hidden="true" size={24} className="animate-spin" /> : null}
            {sending ? t('sending') : t('sendCmr', { n: pages.length })}
          </Button>
        </section>
      )}
    </main>
  );
}
