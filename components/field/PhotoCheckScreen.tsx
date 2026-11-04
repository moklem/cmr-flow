'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FieldScreen } from '@/components/field/FieldScreen';
import { findingReasons } from '@/components/field/finding-text';
import { Button } from '@/components/ui/Button';
import { containRect, fixedLoupe } from '@/lib/client/loupe-math';
import type { PageItem } from '@/lib/client/types';

type Props = {
  item: PageItem;
  /** 1-based page number, used in the accessible name of the photo. */
  pageNumber: number;
  ticked: boolean;
  onTick: (checked: boolean) => void;
  onNext: () => void;
  onRetake: () => void;
  busy: boolean;
};

type Size = { w: number; h: number };

const LOUPE_INSET = 8;
const BULLETS = ['checkReqWhole', 'checkReqSharp', 'checkReqLight', 'checkReqCovered'] as const;

/**
 * Screen A, right after a photo passed (or was deliberately kept through) the automatic quality
 * gate: the WHOLE photo (object-contain) with a fixed 3x magnifier at its bottom right, the four
 * quality requirements, one short responsibility sentence and one per-photo checkbox. The photo
 * takes the space that is left, so the screen never scrolls. The magnifier does not move: no
 * dragging, no keys, no focus marker (SPEC 24.6).
 */
export function PhotoCheckScreen({ item, pageNumber, ticked, onTick, onNext, onRetake, busy }: Props) {
  const t = useTranslations('field');
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<Size>({ w: 0, h: 0 });
  const [natural, setNatural] = useState<Size>({ w: 0, h: 0 });

  const measureBox = useCallback(() => {
    const el = boxRef.current;
    if (el) setBox({ w: el.clientWidth, h: el.clientHeight });
  }, []);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    measureBox();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measureBox);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measureBox]);

  const rect = containRect(box.w, box.h, natural.w, natural.h);
  const loupe = fixedLoupe(rect);

  return (
    <FieldScreen
      compact
      bodyProps={{ 'data-testid': 'photo-check', 'data-file-name': item.file.name }}
      secondary={
        <div className="flex min-h-12 items-center gap-2">
          <div className="min-w-0 flex-1">
            {!ticked ? (
              <p role="status" data-testid="check-hint" className="text-base leading-tight font-semibold text-warn">
                {t('checkHint')}
              </p>
            ) : null}
          </div>
          <Button variant="secondary" block={false} className="shrink-0 px-3" onClick={onRetake} disabled={busy}>
            {t('retakePhoto')}
          </Button>
        </div>
      }
      primary={
        <Button onClick={onNext} disabled={!ticked || busy}>
          {t('next')}
        </Button>
      }
    >
      <h1 className="text-base leading-6 font-semibold">{t('checkHeading')}</h1>
      <div
        ref={boxRef}
        data-testid="photo-preview"
        className="relative min-h-24 flex-1 overflow-hidden rounded-lg border-2 border-line bg-panel"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
        <img
          src={item.url}
          alt={t('pageAlt', { n: pageNumber })}
          draggable={false}
          onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          className="absolute inset-0 h-full w-full object-contain"
        />
        {loupe ? (
          <div
            aria-hidden="true"
            data-testid="photo-loupe"
            className="pointer-events-none absolute border-[3px] border-ink bg-surface bg-no-repeat outline outline-2 outline-white"
            style={{
              width: loupe.loupeW,
              height: loupe.loupeH,
              right: box.w - rect.x - rect.w + LOUPE_INSET,
              bottom: box.h - rect.y - rect.h + LOUPE_INSET,
              backgroundImage: `url("${item.url}")`,
              backgroundSize: `${loupe.view.backgroundWidth}px ${loupe.view.backgroundHeight}px`,
              backgroundPosition: `${-loupe.view.offsetX}px ${-loupe.view.offsetY}px`,
            }}
          />
        ) : null}
      </div>
      {item.findings.length > 0 ? (
        <p className="text-base leading-5 text-warn">
          {t('pageQualityWarning', { reasons: findingReasons(item.findings, (k) => t(k)) })}
        </p>
      ) : null}
      <ul className="list-disc pl-6 text-base leading-5">
        {BULLETS.map((key) => (
          <li key={key}>{t(key)}</li>
        ))}
      </ul>
      <p className="text-base leading-5 text-ink-muted">{t('checkInfo')}</p>
      <label className="flex min-h-12 items-center gap-3 text-base leading-tight font-semibold">
        <input
          type="checkbox"
          data-testid="quality-checkbox"
          required
          checked={ticked}
          onChange={(e) => onTick(e.target.checked)}
          className="h-7 w-7 shrink-0 accent-accent"
        />
        <span>{t('checkConfirm')}</span>
      </label>
    </FieldScreen>
  );
}
