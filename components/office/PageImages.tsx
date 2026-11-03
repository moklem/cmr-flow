'use client';

import { RotateCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { PanZoomImage } from '@/components/ui/PanZoomImage';

type PageRef = { id: string; page: number };

const BTN =
  'inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg border-2 border-ink bg-surface px-2 text-base font-semibold disabled:opacity-40';

/**
 * Page images for the record page (UI-SPEC O3). Zoom, pan and rotation are view-only CSS transforms
 * (see PanZoomImage): the stored original is never altered and nothing is persisted.
 */
export function PageImages({ pages, publicId }: { pages: PageRef[]; publicId: string }) {
  const t = useTranslations('office.pages');
  const [index, setIndex] = useState(0);
  const [rotation, setRotation] = useState(0);

  if (pages.length === 0) return <p className="rounded-lg bg-panel p-4">{t('none')}</p>;
  const current = pages[Math.min(index, pages.length - 1)]!;

  function select(i: number) {
    setIndex(i);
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

      {/* Remounted per page so every page starts at fit. */}
      <PanZoomImage
        key={current.id}
        src={`/api/internal/office/files/${encodeURIComponent(current.id)}`}
        alt={t('alt', { n: index + 1, publicId })}
        rotation={rotation}
        buttonClassName={BTN}
        iconSize={20}
        resetLabel={t('reset')}
        onReset={() => setRotation(0)}
        toolbarExtra={
          <button
            type="button"
            className={BTN}
            aria-label={t('rotate')}
            onClick={() => setRotation((r) => (r + 90) % 360)}
          >
            <RotateCw aria-hidden="true" size={20} />
          </button>
        }
        className="gap-3"
        stageClassName="h-[calc(100dvh-14rem)] min-h-96 rounded-lg border border-line-soft bg-panel"
        scrollable
        showHint
        imageTestId="page-image"
      />
      <p className="text-base text-ink-muted">{t('viewOnly')}</p>
    </section>
  );
}
