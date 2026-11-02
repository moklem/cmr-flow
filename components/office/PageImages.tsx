'use client';

import { Minus, Plus, RotateCw, ScanSearch } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

type PageRef = { id: string; page: number };

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const STEP = 0.5;

const BTN =
  'inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg border-2 border-ink bg-surface px-2 text-base font-semibold';

/**
 * Page images for the record page (UI-SPEC O3). Zoom and rotation are view-only CSS transforms:
 * the stored original is never altered and nothing is persisted.
 */
export function PageImages({ pages, publicId }: { pages: PageRef[]; publicId: string }) {
  const t = useTranslations('office.pages');
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  if (pages.length === 0) return <p className="rounded-lg bg-panel p-4">{t('none')}</p>;
  const current = pages[Math.min(index, pages.length - 1)]!;

  function select(i: number) {
    setIndex(i);
    setZoom(1);
    setRotation(0);
  }

  return (
    <section aria-label={t('heading')} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {pages.length > 1 &&
          pages.map((p, i) => (
            <button
              key={p.id}
              type="button"
              onClick={() => select(i)}
              aria-pressed={i === index}
              aria-label={t('show', { n: i + 1 })}
              className={`${BTN} ${i === index ? 'bg-ink text-surface' : ''}`}
            >
              {i + 1}
            </button>
          ))}
        <span className="ml-auto text-base font-semibold" data-testid="page-indicator">
          {t('page', { n: index + 1, total: pages.length })}
        </span>
      </div>

      <div className="flex gap-2">
        <button type="button" className={BTN} aria-label={t('zoomOut')} onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z - STEP))} disabled={zoom <= MIN_ZOOM}>
          <Minus aria-hidden="true" size={20} />
        </button>
        <button type="button" className={BTN} aria-label={t('zoomIn')} onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z + STEP))} disabled={zoom >= MAX_ZOOM}>
          <Plus aria-hidden="true" size={20} />
        </button>
        <button type="button" className={BTN} aria-label={t('rotate')} onClick={() => setRotation((r) => (r + 90) % 360)}>
          <RotateCw aria-hidden="true" size={20} />
        </button>
        <button type="button" className={BTN} aria-label={t('reset')} onClick={() => { setZoom(1); setRotation(0); }}>
          <ScanSearch aria-hidden="true" size={20} />
        </button>
      </div>

      <div className="max-h-[calc(100dvh-14rem)] overflow-auto rounded-lg border border-line-soft bg-panel">
        {/* eslint-disable-next-line @next/next/no-img-element -- authenticated bytes from our own API, not optimizable */}
        <img
          src={`/api/internal/office/files/${encodeURIComponent(current.id)}`}
          alt={t('alt', { n: index + 1, publicId })}
          data-testid="page-image"
          className="block h-auto w-full origin-center transition-transform"
          style={{ transform: `rotate(${rotation}deg) scale(${zoom})` }}
        />
      </div>
      <p className="text-base text-ink-muted">{t('viewOnly')}</p>
    </section>
  );
}
