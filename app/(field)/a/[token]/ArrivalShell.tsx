'use client';

import { Camera } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { FieldHeader } from '@/components/field/FieldHeader';
import { FieldScreen } from '@/components/field/FieldScreen';
import { Chip } from '@/components/ui/Chip';
import { useRouteToken } from '@/lib/client/capture-token';
import { CaptureShell } from '../../s/[token]/CaptureShell';

type Info = { dsvOrderId: string; terminal: string; gate: string | null };
type State = { kind: 'checking' } | { kind: 'invalid' } | { kind: 'offline' } | { kind: 'ok'; info: Info };

const SHELL = 'mx-auto flex h-screen w-full max-w-[480px] flex-col overflow-hidden px-4 supports-[height:100dvh]:h-dvh';

/**
 * The page behind the individual QR code of one truck visit (SPEC 24.12): the terminal and gate at the
 * top, the order, and one big button at the bottom. The button opens the camera straight away (the
 * hidden file input is clicked in the tap handler itself, which every browser accepts), and the photo
 * continues in the normal capture flow. There is no workflow to choose and no login.
 */
export function ArrivalShell() {
  const t = useTranslations('arrival');
  // From the browser location, not from router state: a cached shell may belong to another token (NFR-03).
  const token = useRouteToken();
  const [state, setState] = useState<State>({ kind: 'checking' });
  const [photo, setPhoto] = useState<File | null>(null);
  const [started, setStarted] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch(`/api/internal/arrivals/${encodeURIComponent(token)}`)
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) {
          setState({ kind: 'invalid' });
          return;
        }
        setState({ kind: 'ok', info: (await res.json()) as Info });
      })
      .catch(() => {
        // No signal at the gate: the place cannot be shown, but the picture can still be taken and
        // queued. The upload itself reports a code that really is invalid.
        if (!cancelled) setState({ kind: 'offline' });
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhoto(file);
    setStarted(true);
  }

  if (started) {
    return <CaptureShell arrival={{ initialFile: photo, onInitialFileUsed: () => setPhoto(null) }} />;
  }

  if (state.kind === 'checking') {
    return (
      <main className={SHELL}>
        <FieldHeader />
        <p role="status" className="text-lg">
          {t('checking')}
        </p>
      </main>
    );
  }

  if (state.kind === 'invalid') {
    return (
      <main className={SHELL}>
        <FieldHeader />
        <p role="alert" data-testid="arrival-invalid" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
          {t('invalid')}
        </p>
      </main>
    );
  }

  const info = state.kind === 'ok' ? state.info : null;
  return (
    <main className={SHELL}>
      <FieldHeader />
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
      <FieldScreen
        bodyProps={{ 'data-testid': 'arrival-screen' }}
        primary={
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex min-h-16 w-full items-center justify-center gap-3 rounded-lg border-2 border-accent bg-accent px-4 text-xl font-semibold text-on-accent hover:border-accent-strong hover:bg-accent-strong"
          >
            <Camera aria-hidden="true" size={28} />
            {t('takePicture')}
          </button>
        }
      >
        {info ? (
          <div className="flex flex-1 flex-col justify-center gap-4">
            <section aria-labelledby="arrival-terminal-label" className="flex flex-col gap-1">
              <p id="arrival-terminal-label" className="text-lg font-semibold text-ink-muted">
                {t('goTo')}
              </p>
              <h1 data-testid="arrival-terminal" className="text-4xl leading-tight font-bold break-words">
                {info.terminal}
              </h1>
              {info.gate ? (
                <p
                  data-testid="arrival-gate"
                  className="mt-1 w-fit rounded-lg border-4 border-ink px-4 py-2 text-4xl font-bold break-words"
                >
                  {t('gate', { gate: info.gate })}
                </p>
              ) : null}
            </section>
            <div>
              <Chip tone="info">{t('order', { ref: info.dsvOrderId })}</Chip>
            </div>
            <p className="text-lg">{t('afterSigned')}</p>
            <p className="text-base text-ink-muted">{t('pictureFor')}</p>
          </div>
        ) : (
          <div className="flex flex-1 flex-col justify-center gap-4">
            <p role="status" data-testid="arrival-offline" className="rounded-lg bg-warn-bg p-4 text-lg text-warn">
              {t('offlineNote')}
            </p>
            <p className="text-lg">{t('afterSigned')}</p>
          </div>
        )}
      </FieldScreen>
    </main>
  );
}
