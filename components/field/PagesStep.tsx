'use client';

import { Camera, ChevronDown, ChevronUp, LoaderCircle, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Button } from '@/components/ui/Button';
import { AttestationPanel } from '@/components/field/AttestationPanel';
import { PhotoPreview } from '@/components/field/PhotoPreview';
import { QualitySheet } from '@/components/field/QualitySheet';
import { ZoomViewer } from '@/components/ui/ZoomViewer';
import {
  EMPTY_TICK,
  buildAttestation,
  canSend,
  effectiveTick,
  pagesKey,
  type AttestationTick,
} from '@/lib/client/attestation';
import { newUuid } from '@/lib/client/device';
import { preprocessImage, type PreprocessResult } from '@/lib/client/preprocess';
import { assessQuality, type QualityReason, type QualityResult } from '@/lib/client/quality';
import { GATE_CLOSED, gateReducer, type GateAction, type GateState } from '@/lib/client/quality-gate';
import { MAX_PAGES, type AttestationClaim, type CaptureMeta, type PageItem, type QualityFinding } from '@/lib/client/types';

const UNDO_MS = 6000;

type Props = {
  pages: PageItem[];
  setPages: Dispatch<SetStateAction<PageItem[]>>;
  /** The moment chosen in step 2; decides the wording of the confirmation. */
  moment: CaptureMeta['moment'];
  onSend: (attestation: AttestationClaim) => void;
  sending: boolean;
  /** Message key of a failed send, shown above the Send button. */
  errorKey?: 'sendPrepFailed';
  linkReady: boolean;
};

type Removed = { item: PageItem; index: number };
type Pending = { processed: PreprocessResult; quality: QualityResult };

const REASON_KEY = {
  blurry: 'qualityReasonBlurry',
  dark: 'qualityReasonDark',
  bright: 'qualityReasonBright',
  small: 'qualityReasonSmall',
} as const;

function findingFor(reason: QualityReason, q: QualityResult): QualityFinding {
  const metric = reason === 'blurry' ? q.metrics.variance : reason === 'small' ? q.metrics.shortSide : q.metrics.luminance;
  return { reason, metric: Math.round(metric * 10) / 10 };
}

/**
 * F3: take 1-4 photos, see the whole selected photo with a loupe, reorder with buttons, remove with
 * a 6 second undo, and confirm once (readable and signed) before Send (SPEC 24.5).
 */
export function PagesStep({ pages, setPages, moment, onSend, sending, errorKey, linkReady }: Props) {
  const t = useTranslations('field');
  const inputRef = useRef<HTMLInputElement>(null);
  const [removed, setRemoved] = useState<Removed | null>(null);
  const removedRef = useRef<Removed | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [zoomId, setZoomId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [tick, setTick] = useState<AttestationTick>(EMPTY_TICK);
  const [preparing, setPreparing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [gate, setGate] = useState<GateState>(GATE_CLOSED);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  function finalizeRemoved() {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (removedRef.current) URL.revokeObjectURL(removedRef.current.item.url);
    removedRef.current = null;
    setRemoved(null);
  }

  function addItem(file: File, findings: QualityFinding[]) {
    const item: PageItem = { id: newUuid(), file, url: URL.createObjectURL(file), findings };
    setPages((prev) => (prev.length >= MAX_PAGES ? prev : [...prev, item]));
    setPreviewId(item.id);
  }

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || pages.length >= MAX_PAGES || preparing) return;
    setFailed(false);
    setPreparing(true);
    try {
      const processed = await preprocessImage(file);
      const quality = assessQuality({
        gray: processed.gray,
        w: processed.grayW,
        h: processed.grayH,
        originalWidth: processed.originalWidth,
        originalHeight: processed.originalHeight,
      });
      if (quality.ok) addItem(processed.file, []);
      else {
        setPending({ processed, quality });
        setGate(gateReducer(GATE_CLOSED, { type: 'failed', reasons: quality.reasons }));
      }
    } catch {
      setFailed(true);
    } finally {
      setPreparing(false);
    }
  }

  /** Strict gate (FR-B-06): the failed photo is only added after Send anyway and Keep this photo. */
  function onGateAction(action: GateAction) {
    const next = gateReducer(gate, action);
    if (next.step === 'kept' && pending) {
      addItem(
        pending.processed.file,
        pending.quality.reasons.map((r) => findingFor(r, pending.quality)),
      );
      setPending(null);
      setGate(GATE_CLOSED);
      return;
    }
    if (next.step === 'closed' && gate.step !== 'closed') {
      // Retake or Escape: the failed photo is dropped and the camera opens again.
      setPending(null);
      setGate(GATE_CLOSED);
      inputRef.current?.click();
      return;
    }
    setGate(next);
  }

  function move(index: number, delta: -1 | 1) {
    setPages((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const a = next[index]!;
      next[index] = next[target]!;
      next[target] = a;
      return next;
    });
  }

  function remove(index: number) {
    const item = pages[index];
    if (!item) return;
    finalizeRemoved();
    setPages((prev) => prev.filter((p) => p.id !== item.id));
    const entry = { item, index };
    removedRef.current = entry;
    setRemoved(entry);
    timerRef.current = setTimeout(finalizeRemoved, UNDO_MS);
  }

  function undo() {
    const entry = removedRef.current;
    if (!entry) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    removedRef.current = null;
    setRemoved(null);
    setPages((prev) => {
      const next = [...prev];
      next.splice(Math.min(entry.index, next.length), 0, entry.item);
      return next.slice(0, MAX_PAGES);
    });
  }

  const full = pages.length >= MAX_PAGES;
  const zoomItem = pages.find((p) => p.id === zoomId);
  const zoomIndex = zoomItem ? pages.indexOf(zoomItem) : -1;
  // The newest page unless one was picked; falls back to the newest when the picked one is gone.
  const previewItem = pages.find((p) => p.id === previewId) ?? pages[pages.length - 1];
  const previewIndex = previewItem ? pages.indexOf(previewItem) : -1;
  // Read through effectiveTick: any add, remove, reorder or undo-restore resets the tick (D3).
  const ticked = effectiveTick(tick, pages);
  const sendable = canSend(pages, tick);

  return (
    <section className="flex flex-col gap-6">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => void onPick(e)}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
      />

      {pages.length === 0 ? (
        <>
          <div>
            <h1 className="text-2xl font-semibold">{t('emptyHeading')}</h1>
            <p className="mt-2 text-lg">{t('emptyBody')}</p>
          </div>
          <Button onClick={() => inputRef.current?.click()} disabled={!linkReady || preparing}>
            <Camera aria-hidden="true" size={24} />
            {t('takePhoto')}
          </Button>
        </>
      ) : (
        <>
          {previewItem ? (
            <PhotoPreview
              key={previewItem.id}
              src={previewItem.url}
              pageNumber={previewIndex + 1}
              onOpenFullScreen={() => setZoomId(previewItem.id)}
            />
          ) : null}

          <ul className="flex flex-col gap-3">
            {pages.map((item, i) => (
              <li
                key={item.id}
                data-file-name={item.file.name}
                className="flex flex-col gap-2 rounded-lg bg-panel p-3"
              >
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setPreviewId(item.id)}
                    aria-label={t('previewPage', { n: i + 1 })}
                    aria-pressed={item.id === previewItem?.id}
                    className={`h-24 w-24 shrink-0 overflow-hidden rounded-lg border-2 bg-surface ${
                      item.id === previewItem?.id ? 'border-4 border-ink' : 'border-line'
                    }`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
                    <img src={item.url} alt="" className="h-full w-full object-cover" />
                  </button>
                  <div className="flex flex-col gap-1">
                    <p className="text-lg font-semibold">{t('pageOf', { n: i + 1, total: pages.length })}</p>
                    {item.findings.length > 0 ? (
                      <p className="text-base text-warn">
                        {t('pageQualityWarning', {
                          reasons: item.findings
                            .map((f) => (f.reason in REASON_KEY ? t(REASON_KEY[f.reason as QualityReason]) : f.reason))
                            .join(', '),
                        })}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    block={false}
                    className="flex-1 px-2"
                    disabled={sending || i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <ChevronUp aria-hidden="true" size={22} />
                    {t('moveUp')}
                  </Button>
                  <Button
                    variant="secondary"
                    block={false}
                    className="flex-1 px-2"
                    disabled={sending || i === pages.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ChevronDown aria-hidden="true" size={22} />
                    {t('moveDown')}
                  </Button>
                  <Button
                    variant="destructive"
                    block={false}
                    className="flex-1 px-2"
                    disabled={sending}
                    onClick={() => remove(i)}
                  >
                    <Trash2 aria-hidden="true" size={22} />
                    {t('remove')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>

          <div className="flex flex-col gap-2">
            <Button variant="secondary" onClick={() => inputRef.current?.click()} disabled={full || sending || preparing}>
              <Camera aria-hidden="true" size={24} />
              {t('addPage')}
            </Button>
            {full ? <p className="text-base text-ink-muted">{t('maxPages')}</p> : null}
          </div>

          <AttestationPanel
            moment={moment}
            ticked={ticked}
            disabled={sending}
            onChange={(checked) =>
              setTick({ ticked: checked, pagesKey: pagesKey(pages), at: checked ? new Date().toISOString() : null })
            }
          />

          {!sendable ? (
            <p role="status" data-testid="send-hint" className="text-lg font-semibold text-warn">
              {t('attestTickBox')}
            </p>
          ) : null}

          {errorKey ? (
            <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
              {t(errorKey)}
            </p>
          ) : null}

          <Button
            onClick={() => onSend(buildAttestation(moment, tick.at ?? new Date().toISOString()))}
            disabled={sending || preparing || !sendable}
          >
            {t('sendCmr', { n: pages.length })}
          </Button>
        </>
      )}

      {failed ? (
        <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
          {t('photoFailed')}
        </p>
      ) : null}

      {preparing ? (
        <p role="status" className="flex items-center gap-2 text-lg">
          <LoaderCircle aria-hidden="true" size={24} className="animate-spin" />
          {t('preparingPhoto')}
        </p>
      ) : null}

      <QualitySheet state={gate} onAction={onGateAction} />

      {removed ? (
        <div
          role="status"
          className="fixed inset-x-0 bottom-0 z-10 mx-auto flex w-full max-w-[480px] items-center justify-between gap-2 border-t-2 border-ink bg-surface p-3"
        >
          <span className="text-lg">{t('pageRemoved')}</span>
          <Button variant="secondary" block={false} onClick={undo}>
            {t('undo')}
          </Button>
        </div>
      ) : null}

      {zoomItem ? (
        <ZoomViewer
          src={zoomItem.url}
          alt={t('pageAlt', { n: zoomIndex + 1 })}
          open
          onClose={() => setZoomId(null)}
        />
      ) : null}
    </section>
  );
}
