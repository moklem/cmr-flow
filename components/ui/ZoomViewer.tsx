'use client';

import { Minus, Plus, RotateCcw, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

type Props = { src: string; alt: string; open: boolean; onClose: () => void };
type View = { scale: number; x: number; y: number };

const MIN_SCALE = 1;
const MAX_SCALE = 6;
const STEP = 1.5;
const RESET: View = { scale: 1, x: 0, y: 0 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Full-screen image viewer on a native modal <dialog> (focus trap and Escape come with it).
 * Zoom works by pinch, double tap and the visible + / - / Reset / Close buttons; drag pans.
 */
export function ZoomViewer({ src, alt, open, onClose }: Props) {
  const t = useTranslations('common');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<View>(RESET);
  const viewRef = useRef<View>(RESET);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinchStart = useRef<{ dist: number; scale: number } | null>(null);
  const lastTap = useRef(0);

  const apply = useCallback((next: View) => {
    const scale = clamp(next.scale, MIN_SCALE, MAX_SCALE);
    // Back at 1x the image is centred again.
    const v = scale === 1 ? RESET : { scale, x: next.x, y: next.y };
    viewRef.current = v;
    setView(v);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      viewRef.current = RESET;
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinchStart.current = { dist: Math.hypot(a!.x - b!.x, a!.y - b!.y), scale: viewRef.current.scale };
    } else if (pointers.current.size === 1) {
      const now = Date.now();
      if (now - lastTap.current < 300) {
        apply(viewRef.current.scale > 1 ? RESET : { scale: 2.5, x: 0, y: 0 });
        lastTap.current = 0;
      } else {
        lastTap.current = now;
      }
    }
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinchStart.current) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      apply({ ...viewRef.current, scale: pinchStart.current.scale * (dist / pinchStart.current.dist) });
    } else if (pointers.current.size === 1 && viewRef.current.scale > 1) {
      apply({
        scale: viewRef.current.scale,
        x: viewRef.current.x + (e.clientX - prev.x),
        y: viewRef.current.y + (e.clientY - prev.y),
      });
    }
  }

  function onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinchStart.current = null;
  }

  const zoomBy = (factor: number) => apply({ ...viewRef.current, scale: viewRef.current.scale * factor });
  const btn =
    'inline-flex min-h-14 min-w-14 items-center justify-center rounded-lg border-2 border-white bg-black text-white';

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onCancel={onClose}
      aria-label={alt}
      className="m-0 h-dvh max-h-none w-dvw max-w-none bg-black p-0 text-white backdrop:bg-black"
    >
      <div className="flex h-full w-full flex-col">
        <div className="flex items-center justify-between gap-2 p-2">
          <div className="flex gap-2">
            <button type="button" className={btn} aria-label={t('zoomIn')} onClick={() => zoomBy(STEP)}>
              <Plus aria-hidden="true" size={28} />
            </button>
            <button type="button" className={btn} aria-label={t('zoomOut')} onClick={() => zoomBy(1 / STEP)}>
              <Minus aria-hidden="true" size={28} />
            </button>
            <button type="button" className={btn} aria-label={t('zoomReset')} onClick={() => apply(RESET)}>
              <RotateCcw aria-hidden="true" size={28} />
            </button>
          </div>
          <button type="button" className={btn} aria-label={t('zoomClose')} onClick={onClose}>
            <X aria-hidden="true" size={28} />
          </button>
        </div>
        <div
          className="relative min-h-0 flex-1 touch-none overflow-hidden"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- local blob/object URL, not optimisable */}
          <img
            src={src}
            alt={alt}
            draggable={false}
            className="h-full w-full object-contain select-none"
            style={{
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
              transformOrigin: 'center',
            }}
          />
        </div>
      </div>
    </dialog>
  );
}
