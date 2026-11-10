'use client';

import { Camera, LoaderCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { FieldScreen } from '@/components/field/FieldScreen';
import { PagesScreen } from '@/components/field/PagesScreen';
import { PhotoCheckScreen } from '@/components/field/PhotoCheckScreen';
import { QualitySheet } from '@/components/field/QualitySheet';
import { Button } from '@/components/ui/Button';
import {
  EMPTY_SIGNATURE,
  buildAttestation,
  canSend,
  effectiveSignature,
  pagesKey,
  type SignatureTick,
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
  /** The moment chosen in step 2; decides the wording of the signature box. */
  moment: CaptureMeta['moment'];
  onSend: (attestation: AttestationClaim) => void;
  sending: boolean;
  /** Message key of a failed send, shown on the pages screen. */
  errorKey?: 'sendPrepFailed';
  linkReady: boolean;
  /** Tells the breadcrumbs whether the driver is taking/checking a photo or on the send screen. */
  onPhase: (phase: 'photo' | 'send') => void;
  /** Counts up when a breadcrumb asks to leave the photo check for the send screen. */
  leaveCheckSignal: number;
  /**
   * A photo the driver already took on the arrival page (the camera opened from its one button). It is
   * processed once, as if it had been picked here, and then handed back through onInitialFileUsed.
   */
  initialFile?: File | null;
  onInitialFileUsed?: () => void;
};

type Removed = { item: PageItem; index: number };
type Pending = { processed: PreprocessResult; quality: QualityResult };
/** A photo that passed the gate and waits for its photo check tick on Screen A. It is not a page yet. */
type Candidate = { item: PageItem; ticked: boolean };

function findingFor(reason: QualityReason, q: QualityResult): QualityFinding {
  const metric = reason === 'blurry' ? q.metrics.variance : reason === 'small' ? q.metrics.shortSide : q.metrics.luminance;
  return { reason, metric: Math.round(metric * 10) / 10 };
}

/**
 * F3 as click-through screens (SPEC 24.6): take a photo, pass the automatic quality gate, check
 * the whole photo on Screen A (per-photo tick), then see the pages and tick the signature on
 * Screen B and send. Without any page the empty screen asks for the first photo.
 */
export function PagesStep({
  pages,
  setPages,
  moment,
  onSend,
  sending,
  errorKey,
  linkReady,
  onPhase,
  leaveCheckSignal,
  initialFile,
  onInitialFileUsed,
}: Props) {
  const t = useTranslations('field');
  const inputRef = useRef<HTMLInputElement>(null);
  const [removed, setRemoved] = useState<Removed | null>(null);
  const removedRef = useRef<Removed | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  /** Set while a page is being retaken: the new photo replaces this page instead of being added. */
  const [replaceId, setReplaceId] = useState<string | null>(null);
  const candidateRef = useRef<Candidate | null>(null);
  const [signature, setSignature] = useState<SignatureTick>(EMPTY_SIGNATURE);
  const [preparing, setPreparing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [gate, setGate] = useState<GateState>(GATE_CLOSED);

  useEffect(() => {
    candidateRef.current = candidate;
  }, [candidate]);

  const phase = candidate || pages.length === 0 ? 'photo' : 'send';
  useEffect(() => {
    onPhase(phase);
  }, [phase, onPhase]);

  // A breadcrumb asked to go back to the pages: drop the photo that is being checked.
  const seenLeave = useRef(leaveCheckSignal);
  useEffect(() => {
    if (seenLeave.current === leaveCheckSignal) return;
    seenLeave.current = leaveCheckSignal;
    if (candidateRef.current) URL.revokeObjectURL(candidateRef.current.item.url);
    setCandidate(null);
    setReplaceId(null);
  }, [leaveCheckSignal]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      // A photo that never became a page must not leave its object URL behind.
      if (candidateRef.current) URL.revokeObjectURL(candidateRef.current.item.url);
    };
  }, []);

  function finalizeRemoved() {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (removedRef.current) URL.revokeObjectURL(removedRef.current.item.url);
    removedRef.current = null;
    setRemoved(null);
  }

  /** The photo passed the gate (or was kept on purpose): it goes to Screen A, not to the pages yet. */
  function offerForCheck(file: File, findings: QualityFinding[]) {
    const item: PageItem = { id: newUuid(), file, url: URL.createObjectURL(file), findings, qualityConfirmedAt: null };
    setCandidate((prev) => {
      if (prev) URL.revokeObjectURL(prev.item.url);
      return { item, ticked: false };
    });
  }

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    await processFile(file);
  }

  async function processFile(file: File | undefined) {
    if (!file || (!replaceId && pages.length >= MAX_PAGES) || preparing) return;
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
      if (quality.ok) offerForCheck(processed.file, []);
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

  // The photo from the arrival page enters the flow exactly once.
  const initialUsed = useRef(false);
  useEffect(() => {
    if (!initialFile || initialUsed.current) return;
    initialUsed.current = true;
    void processFile(initialFile);
    onInitialFileUsed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once for the handed-over photo
  }, [initialFile]);

  /** Strict gate (FR-B-06): the failed photo only reaches Screen A after Send anyway and Keep this photo. */
  function onGateAction(action: GateAction) {
    const next = gateReducer(gate, action);
    if (next.step === 'kept' && pending) {
      offerForCheck(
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

  /** Screen A, Next: the photo becomes a page, with the time of its photo check tick. */
  function confirmCandidate() {
    if (!candidate?.ticked) return;
    const item: PageItem = { ...candidate.item, qualityConfirmedAt: new Date().toISOString() };
    const target = replaceId ? pages.find((p) => p.id === replaceId) : undefined;
    if (target) {
      // Retaken page: the new photo takes the place of the old one.
      URL.revokeObjectURL(target.url);
      setSignature(EMPTY_SIGNATURE);
      setPages((prev) => prev.map((p) => (p.id === target.id ? item : p)));
      setSelectedId(item.id);
    } else if (pages.length >= MAX_PAGES) {
      URL.revokeObjectURL(item.url);
    } else {
      setSignature(EMPTY_SIGNATURE);
      setPages((prev) => (prev.length >= MAX_PAGES ? prev : [...prev, item]));
      setSelectedId(item.id);
    }
    setReplaceId(null);
    setCandidate(null);
  }

  /** Screen A, Retake: the photo is dropped (a new one needs a new tick) and the camera opens again. */
  function retakeCandidate() {
    if (candidate) URL.revokeObjectURL(candidate.item.url);
    setCandidate(null);
    inputRef.current?.click();
  }

  function move(index: number, delta: -1 | 1) {
    setSignature(EMPTY_SIGNATURE);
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
    setSignature(EMPTY_SIGNATURE);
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
    setSignature(EMPTY_SIGNATURE);
    setPages((prev) => {
      const next = [...prev];
      next.splice(Math.min(entry.index, next.length), 0, entry.item);
      return next.slice(0, MAX_PAGES);
    });
  }

  const full = pages.length >= MAX_PAGES;
  // Every page change clears the tick explicitly (an undo that restores the very same list must not
  // bring an old tick back); reading it through effectiveSignature is the second line of defence.
  const signed = effectiveSignature(signature, pages);
  const sendable = canSend(pages, signature);

  function send() {
    const claim = buildAttestation(moment, pages, signature, new Date().toISOString());
    if (claim) onSend(claim);
  }

  let screen: React.ReactNode;
  if (candidate) {
    screen = (
      <PhotoCheckScreen
        key={candidate.item.id}
        item={candidate.item}
        pageNumber={replaceId ? pages.findIndex((p) => p.id === replaceId) + 1 : pages.length + 1}
        ticked={candidate.ticked}
        onTick={(checked) => setCandidate((prev) => (prev ? { ...prev, ticked: checked } : prev))}
        onNext={confirmCandidate}
        onRetake={retakeCandidate}
        busy={preparing}
      />
    );
  } else if (pages.length > 0) {
    screen = (
      <PagesScreen
        pages={pages}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onMove={move}
        onRemove={remove}
        onRetakePage={() => {
          const current = pages.find((p) => p.id === selectedId) ?? pages[pages.length - 1];
          if (!current) return;
          setReplaceId(current.id);
          inputRef.current?.click();
        }}
        removedNotice={removed !== null}
        onUndo={undo}
        signed={signed}
        onSign={(checked) =>
          setSignature({ ticked: checked, pagesKey: pagesKey(pages), at: checked ? new Date().toISOString() : null })
        }
        onAddPage={() => {
          setReplaceId(null);
          inputRef.current?.click();
        }}
        onSend={send}
        moment={moment}
        sending={sending}
        preparing={preparing}
        photoFailed={failed}
        errorKey={errorKey}
        full={full}
        sendable={sendable}
      />
    );
  } else {
    screen = (
      <FieldScreen
        bodyProps={{ 'data-testid': 'empty-screen' }}
        primary={
          <Button onClick={() => inputRef.current?.click()} disabled={!linkReady || preparing}>
            <Camera aria-hidden="true" size={24} />
            {t('takePhoto')}
          </Button>
        }
      >
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          <span className="flex h-28 w-28 items-center justify-center rounded-full bg-info-bg text-accent">
            <Camera aria-hidden="true" size={56} />
          </span>
          <h1 className="text-xl font-semibold">{t('emptyHeading')}</h1>
          <p className="text-lg">{t('emptyBody')}</p>
        </div>
        {removed ? (
          <div role="status" className="flex items-center justify-between gap-2 rounded-lg bg-panel px-3">
            <span className="text-base">{t('pageRemoved')}</span>
            <Button variant="secondary" block={false} onClick={undo}>
              {t('undo')}
            </Button>
          </div>
        ) : null}
        {failed ? (
          <p role="alert" className="rounded-lg bg-bad-bg p-3 text-base text-bad">
            {t('photoFailed')}
          </p>
        ) : null}
        {preparing ? (
          <p role="status" className="flex items-center gap-2 text-lg">
            <LoaderCircle aria-hidden="true" size={24} className="animate-spin" />
            {t('preparingPhoto')}
          </p>
        ) : null}
      </FieldScreen>
    );
  }

  return (
    <>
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
      {screen}
      <QualitySheet state={gate} onAction={onGateAction} />
    </>
  );
}
