'use client';

import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import {
  BUTTON_STEP,
  MIN_ZOOM,
  RESET_VIEW,
  clampView,
  distance,
  isZoomed,
  makeGeometry,
  panBy,
  pinch,
  toCentreRelative,
  toggleZoom,
  wheelZoomFactor,
  zoomAt,
  zoomBy,
  type Geometry,
  type Point,
  type Size,
  type View,
} from '@/lib/client/zoom-math';

type Props = {
  src: string;
  alt: string;
  /** View-only rotation in degrees (multiples of 90). Changing it resets the zoom. */
  rotation?: number;
  /** Classes for the toolbar buttons; sizes differ between the phone and the office view. */
  buttonClassName: string;
  iconSize?: number;
  /** Accessible name of the reset button (default: "Reset zoom"). */
  resetLabel?: string;
  /** Called after the reset button was used, so the parent can reset its own view state (rotation). */
  onReset?: () => void;
  /** Extra toolbar content right after the reset button (for example a rotate button). */
  toolbarExtra?: ReactNode;
  /** Toolbar content pushed to the far end (for example the Close button of the full-screen viewer). */
  toolbarEnd?: ReactNode;
  className?: string;
  toolbarClassName?: string;
  /** Classes for the image stage. It needs a definite height (h-*, or flex-1 inside a flex column). */
  stageClassName?: string;
  /** Inline in a scrolling page: one-finger touch scrolls the page while not zoomed, and the wheel
   *  scrolls the page instead of zooming out when already at fit. */
  scrollable?: boolean;
  /** Show the usage hint as visible text (otherwise it is only announced to screen readers). */
  showHint?: boolean;
  imageTestId?: string;
};

const TAP_MS = 300;
const DOUBLE_TAP_MS = 350;
const TAP_SLOP_PX = 8;
const DOUBLE_TAP_DIST_PX = 40;
const KEY_PAN_FRACTION = 0.15;
const EPS = 0.001;

type GestureInfo = { downAt: number; startX: number; startY: number; moved: boolean; multi: boolean };

/**
 * Pan/zoom viewer for one image. The image is only displayed through CSS transforms, never modified.
 * Wheel and trackpad pinch zoom towards the pointer, two-finger pinch towards the pinch centre, drag pans
 * (mouse and touch), double click / double tap toggles between fit and a closer zoom, and the toolbar and
 * the keyboard (+ - 0, arrows) do the same without a pointer. Panning is clamped so the image cannot be
 * dragged out of view, and zoom 1 is exactly "fit".
 */
export function PanZoomImage({
  src,
  alt,
  rotation = 0,
  buttonClassName,
  iconSize = 20,
  resetLabel,
  onReset,
  toolbarExtra,
  toolbarEnd,
  className = '',
  toolbarClassName = '',
  stageClassName = '',
  scrollable = false,
  showHint = false,
  imageTestId,
}: Props) {
  const t = useTranslations('common');
  const hintId = useId();
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const [box, setBox] = useState<Size>({ w: 0, h: 0 });
  const [natural, setNatural] = useState<Size>({ w: 0, h: 0 });
  const [view, setView] = useState<View>(RESET_VIEW);
  const [animate, setAnimate] = useState(false);
  const [grabbing, setGrabbing] = useState(false);

  const geo = useMemo<Geometry>(() => makeGeometry(box, natural, rotation), [box, natural, rotation]);

  // Event handlers (and the native wheel listener) read the latest geometry and view through refs, so a
  // burst of pointer events between two renders never works on stale state.
  const geoRef = useRef(geo);
  const viewRef = useRef<View>(RESET_VIEW);
  useLayoutEffect(() => {
    geoRef.current = geo;
  }, [geo]);

  const commit = useCallback((next: View, animated: boolean) => {
    viewRef.current = next;
    setAnimate(animated);
    setView(next);
  }, []);

  // A new rotation changes what "fit" means, so start from fit again ("adjust state while rendering").
  const [seenRotation, setSeenRotation] = useState(rotation);
  if (seenRotation !== rotation) {
    setSeenRotation(rotation);
    setView(RESET_VIEW);
    setAnimate(false);
  }
  useLayoutEffect(() => {
    viewRef.current = RESET_VIEW;
  }, [rotation]);

  // Container size.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Natural image size. onLoad can be missed for an image that finished loading before hydration.
  const readNatural = useCallback(() => {
    const img = imgRef.current;
    if (img && img.naturalWidth > 0) setNatural({ w: img.naturalWidth, h: img.naturalHeight });
  }, []);
  useEffect(() => {
    readNatural();
  }, [readNatural, src]);

  const current = (): View => clampView(viewRef.current, geoRef.current);

  const focalOf = useCallback((clientX: number, clientY: number): Point => {
    const el = stageRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    return toCentreRelative(clientX, clientY, {
      left: r.left + el.clientLeft,
      top: r.top + el.clientTop,
      width: el.clientWidth,
      height: el.clientHeight,
    });
  }, []);

  // Wheel and Safari trackpad pinch need non-passive native listeners to be able to preventDefault.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      const g = geoRef.current;
      if (!(g.fit > 0)) return;
      const cur = clampView(viewRef.current, g);
      const factor = wheelZoomFactor(e.deltaY, e.deltaMode, e.ctrlKey);
      // Inline in a page: at fit, scrolling down keeps scrolling the page instead of being swallowed.
      if (scrollable && !e.ctrlKey && factor < 1 && !isZoomed(cur)) return;
      e.preventDefault();
      commit(zoomAt(cur, cur.zoom * factor, focalOf(e.clientX, e.clientY), g), false);
    };

    // Safari desktop reports trackpad pinch as non-standard gesture events with a cumulative scale.
    let gestureStart: View | null = null;
    type GestureEvent = Event & { scale: number; clientX: number; clientY: number };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gestureStart = clampView(viewRef.current, geoRef.current);
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = geoRef.current;
      const ge = e as GestureEvent;
      if (!gestureStart || !(g.fit > 0)) return;
      commit(zoomAt(gestureStart, gestureStart.zoom * ge.scale, focalOf(ge.clientX, ge.clientY), g), false);
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      gestureStart = null;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGestureChange);
    el.addEventListener('gestureend', onGestureEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
    };
  }, [commit, focalOf, scrollable]);

  // --- pointer gestures ---------------------------------------------------------------------------
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<GestureInfo>({ downAt: 0, startX: 0, startY: 0, moved: false, multi: false });
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const lastPointerType = useRef('mouse');

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!(geoRef.current.fit > 0)) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // The pointer may already be gone; the gesture then simply does not start.
    }
    lastPointerType.current = e.pointerType;
    pointers.current.set(e.pointerId, focalOf(e.clientX, e.clientY));
    if (pointers.current.size === 1) {
      gesture.current = { downAt: Date.now(), startX: e.clientX, startY: e.clientY, moved: false, multi: false };
    } else {
      gesture.current.multi = true;
    }
    if (isZoomed(current())) setGrabbing(true);
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const now = focalOf(e.clientX, e.clientY);
    const g = geoRef.current;
    const g0 = gesture.current;
    if (!g0.moved && Math.hypot(e.clientX - g0.startX, e.clientY - g0.startY) > TAP_SLOP_PX) g0.moved = true;

    if (pointers.current.size === 1) {
      pointers.current.set(e.pointerId, now);
      if (isZoomed(current())) commit(panBy(viewRef.current, now.x - prev.x, now.y - prev.y, g), false);
    } else if (pointers.current.size === 2) {
      const ids = [...pointers.current.keys()];
      const before = ids.map((id) => pointers.current.get(id)!) as [Point, Point];
      pointers.current.set(e.pointerId, now);
      const after = ids.map((id) => pointers.current.get(id)!) as [Point, Point];
      if (distance(before[0], before[1]) > 0) {
        commit(pinch(viewRef.current, before, after, g), false);
        setGrabbing(true);
      }
    }
  }

  function endPointer(e: ReactPointerEvent<HTMLDivElement>, isUp: boolean) {
    if (!pointers.current.delete(e.pointerId)) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Already released (pointerup releases implicitly).
    }
    if (pointers.current.size > 0) return;
    setGrabbing(false);
    const g0 = gesture.current;
    // Touch and pen double tap. (Mouse uses the dblclick event; touch-action stops the browser's own
    // double-tap zoom, and dblclick is not reliable on touch.)
    if (!isUp || e.pointerType === 'mouse' || g0.multi || g0.moved) {
      if (!isUp || g0.moved || g0.multi) lastTap.current = null;
      return;
    }
    const now = Date.now();
    if (now - g0.downAt > TAP_MS) {
      lastTap.current = null;
      return;
    }
    const lt = lastTap.current;
    if (lt && now - lt.t < DOUBLE_TAP_MS && Math.hypot(e.clientX - lt.x, e.clientY - lt.y) < DOUBLE_TAP_DIST_PX) {
      lastTap.current = null;
      commit(toggleZoom(viewRef.current, focalOf(e.clientX, e.clientY), geoRef.current), true);
    } else {
      lastTap.current = { t: now, x: e.clientX, y: e.clientY };
    }
  }

  function onDoubleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (lastPointerType.current !== 'mouse' || !(geoRef.current.fit > 0)) return;
    commit(toggleZoom(viewRef.current, focalOf(e.clientX, e.clientY), geoRef.current), true);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey || !(geoRef.current.fit > 0)) return;
    const g = geoRef.current;
    const cur = current();
    const step = KEY_PAN_FRACTION * Math.min(g.container.w, g.container.h);
    switch (e.key) {
      case '+':
      case '=':
        commit(zoomBy(cur, BUTTON_STEP, g), true);
        break;
      case '-':
      case '_':
        commit(zoomBy(cur, 1 / BUTTON_STEP, g), true);
        break;
      case '0':
        commit(RESET_VIEW, true);
        onReset?.();
        break;
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown': {
        if (!isZoomed(cur)) return; // nothing to move; let the page scroll
        const dx = e.key === 'ArrowLeft' ? step : e.key === 'ArrowRight' ? -step : 0;
        const dy = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0;
        commit(panBy(cur, dx, dy, g), true);
        break;
      }
      default:
        return;
    }
    e.preventDefault();
  }

  // --- render ---------------------------------------------------------------------------------------
  const ready = geo.fit > 0;
  const v = clampView(view, geo);
  const zoomed = isZoomed(v);
  const atMin = v.zoom <= MIN_ZOOM + EPS;
  const atMax = v.zoom >= geo.maxZoom - EPS;

  return (
    <div className={`flex min-h-0 flex-col gap-2 ${className}`}>
      <div className={`flex flex-wrap items-center gap-2 ${toolbarClassName}`}>
        <button
          type="button"
          className={buttonClassName}
          aria-label={t('zoomIn')}
          disabled={!ready || atMax}
          onClick={() => commit(zoomBy(current(), BUTTON_STEP, geoRef.current), true)}
        >
          <Plus aria-hidden="true" size={iconSize} />
        </button>
        <button
          type="button"
          className={buttonClassName}
          aria-label={t('zoomOut')}
          disabled={!ready || atMin}
          onClick={() => commit(zoomBy(current(), 1 / BUTTON_STEP, geoRef.current), true)}
        >
          <Minus aria-hidden="true" size={iconSize} />
        </button>
        <button
          type="button"
          className={buttonClassName}
          aria-label={resetLabel ?? t('zoomReset')}
          onClick={() => {
            commit(RESET_VIEW, true);
            onReset?.();
          }}
        >
          <RotateCcw aria-hidden="true" size={iconSize} />
        </button>
        {toolbarExtra}
        <span className="min-w-14 px-1 text-center text-base font-semibold tabular-nums" data-testid="zoom-level">
          {Math.round(v.zoom * 100)} %
        </span>
        {toolbarEnd ? <div className="ml-auto flex gap-2">{toolbarEnd}</div> : null}
      </div>

      <div
        ref={stageRef}
        role="group"
        tabIndex={0}
        aria-label={alt}
        aria-describedby={hintId}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endPointer(e, true)}
        onPointerCancel={(e) => endPointer(e, false)}
        onLostPointerCapture={(e) => endPointer(e, false)}
        onDoubleClick={onDoubleClick}
        onKeyDown={onKeyDown}
        data-testid="zoom-stage"
        className={`relative min-h-0 select-none overflow-hidden overscroll-contain ${stageClassName}`}
        style={{
          // One finger scrolls the page while an inline image is not zoomed; zoomed (or in the
          // full-screen viewer) the viewer owns every touch gesture.
          touchAction: scrollable && !zoomed ? 'pan-x pan-y' : 'none',
          cursor: !ready ? 'default' : zoomed ? (grabbing ? 'grabbing' : 'grab') : 'zoom-in',
          WebkitTouchCallout: 'none',
          WebkitUserSelect: 'none',
        }}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- local blob/object URL or authenticated API bytes, not optimisable
          <img
            ref={imgRef}
            src={src}
            alt=""
            draggable={false}
            onLoad={readNatural}
            data-testid={imageTestId}
            data-zoom={Number(v.zoom.toFixed(2))}
            className="pointer-events-none absolute top-1/2 left-1/2 block"
            style={
              ready
                ? {
                    width: natural.w,
                    height: natural.h,
                    maxWidth: 'none',
                    marginLeft: -natural.w / 2,
                    marginTop: -natural.h / 2,
                    transform: `translate(${v.x}px, ${v.y}px) rotate(${rotation}deg) scale(${geo.fit * v.zoom})`,
                    transition: animate ? 'transform 150ms ease-out' : 'none',
                  }
                : { maxWidth: 'none', visibility: 'hidden' }
            }
          />
        ) : null}
      </div>
      <p id={hintId} className={showHint ? 'text-base text-ink-muted' : 'sr-only'}>
        {t('zoomHint')}
      </p>
    </div>
  );
}
