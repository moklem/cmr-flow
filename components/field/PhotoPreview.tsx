'use client';

import { Maximize2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import {
  LOUPE_ZOOM,
  containRect,
  loupeView,
  nudgeFocus,
  pointToFocus,
  type Focus,
} from '@/lib/client/loupe-math';

type Props = {
  src: string;
  /** 1-based page number, used in the accessible name. */
  pageNumber: number;
  onOpenFullScreen: () => void;
};

const CENTRE: Focus = { fx: 0.5, fy: 0.5 };
const KEY_STEP = 0.05;
const LOUPE_INSET = 8;
/** The loupe is landscape 4:3 and about this share of the rendered photo width. */
const LOUPE_WIDTH_SHARE = 0.42;

type Size = { w: number; h: number };

/**
 * The whole photo (object-contain, never cropped) with a rectangular 3x loupe at its bottom
 * right. The loupe shows the area around a focus point that follows touch, drag, mouse or arrow
 * keys on the photo (SPEC 24.5). The photo is the already preprocessed, EXIF-correct JPEG.
 */
export function PhotoPreview({ src, pageNumber, onOpenFullScreen }: Props) {
  const t = useTranslations('field');
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [box, setBox] = useState<Size>({ w: 0, h: 0 });
  const [natural, setNatural] = useState<Size>({ w: 0, h: 0 });
  // The focus belongs to one photo: a different src starts again at the centre.
  const [focusState, setFocusState] = useState<{ src: string } & Focus>({ src, ...CENTRE });
  const focus: Focus = focusState.src === src ? focusState : CENTRE;
  const pressed = useRef(false);

  const measure = useCallback(() => {
    const img = imgRef.current;
    if (!img) return;
    setBox({ w: img.clientWidth, h: img.clientHeight });
    setNatural({ w: img.naturalWidth, h: img.naturalHeight });
  }, []);

  useEffect(() => {
    const img = imgRef.current;
    if (!img) return;
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(img);
    return () => ro.disconnect();
  }, [measure, src]);

  const rect = containRect(box.w, box.h, natural.w, natural.h);
  const ready = rect.w > 0 && rect.h > 0;
  const loupeW = Math.round(Math.min(rect.w * LOUPE_WIDTH_SHARE, ((rect.h * 0.6) / 3) * 4));
  const loupeH = Math.round((loupeW * 3) / 4);
  const view = ready && loupeW > 0 ? loupeView({ rect, focus, zoom: LOUPE_ZOOM, loupeW, loupeH }) : null;

  function setFocus(next: Focus) {
    setFocusState({ src, ...next });
  }

  function focusFromPointer(e: React.PointerEvent<HTMLDivElement>) {
    const bounds = e.currentTarget.getBoundingClientRect();
    setFocus(pointToFocus(e.clientX - bounds.left, e.clientY - bounds.top, rect));
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="relative w-full overflow-hidden rounded-lg border-2 border-line bg-panel" data-testid="photo-preview">
        {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
        <img
          ref={imgRef}
          src={src}
          alt=""
          onLoad={measure}
          className="block max-h-[65vh] w-full object-contain"
          draggable={false}
        />
        <div
          role="img"
          tabIndex={0}
          aria-label={t('previewLabel', { n: pageNumber })}
          data-testid="photo-focus-layer"
          className="absolute inset-0 cursor-crosshair"
          style={{ touchAction: 'none' }}
          onPointerDown={(e) => {
            pressed.current = true;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            focusFromPointer(e);
          }}
          onPointerMove={(e) => {
            if (pressed.current || e.pointerType === 'mouse') focusFromPointer(e);
          }}
          onPointerUp={() => {
            pressed.current = false;
          }}
          onPointerCancel={() => {
            pressed.current = false;
          }}
          onKeyDown={(e) => {
            const next = nudgeFocus(view?.focus ?? focus, e.key, KEY_STEP);
            if (next !== (view?.focus ?? focus)) {
              e.preventDefault();
              setFocus(next);
            }
          }}
        />
        {view ? (
          <>
            <div
              aria-hidden="true"
              data-testid="loupe-focus"
              className="pointer-events-none absolute border-2 border-ink outline outline-2 outline-white"
              style={{ left: view.marker.x, top: view.marker.y, width: view.marker.w, height: view.marker.h }}
            />
            <div
              aria-hidden="true"
              data-testid="photo-loupe"
              className="pointer-events-none absolute border-[3px] border-ink bg-surface bg-no-repeat outline outline-2 outline-white"
              style={{
                width: loupeW,
                height: loupeH,
                right: box.w - rect.x - rect.w + LOUPE_INSET,
                bottom: box.h - rect.y - rect.h + LOUPE_INSET,
                backgroundImage: `url("${src}")`,
                backgroundSize: `${view.backgroundWidth}px ${view.backgroundHeight}px`,
                backgroundPosition: `${-view.offsetX}px ${-view.offsetY}px`,
              }}
            />
          </>
        ) : null}
      </div>
      <p className="text-base text-ink-muted">{t('loupeHint')}</p>
      <Button variant="secondary" onClick={onOpenFullScreen}>
        <Maximize2 aria-hidden="true" size={22} />
        {t('zoomPage', { n: pageNumber })}
      </Button>
    </div>
  );
}
