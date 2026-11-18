'use client';

import { Camera, ChevronLeft, ChevronRight, LoaderCircle, RotateCcw, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { FieldScreen } from '@/components/field/FieldScreen';
import { PhotoStage } from '@/components/field/PhotoStage';
import { findingReasons } from '@/components/field/finding-text';
import { Button } from '@/components/ui/Button';
import { signatureTextKey } from '@/lib/client/attestation';
import type { CaptureMeta, PageItem } from '@/lib/client/types';

type Props = {
  pages: PageItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onRemove: (index: number) => void;
  /** Takes a new photo for the selected page and replaces it. */
  onRetakePage: () => void;
  /** True for a few seconds after a page was removed: the inline undo row. */
  removedNotice: boolean;
  onUndo: () => void;
  signed: boolean;
  onSign: (checked: boolean) => void;
  onAddPage: () => void;
  onSend: () => void;
  moment: CaptureMeta['moment'];
  sending: boolean;
  preparing: boolean;
  /** A photo could not be prepared. */
  photoFailed: boolean;
  errorKey?: 'sendPrepFailed';
  full: boolean;
  /** Every page is confirmed and the signature box is ticked for exactly these pages. */
  sendable: boolean;
};

// 16 px labels (UI-SPEC floor): the four actions sit in a 2 x 2 grid, icon next to the label, because
// "Verwijderen" does not fit a quarter of 360 px at 16 px.
const ACTION = 'px-2! text-base! leading-tight';

/**
 * Screen B: the selected page large (zoomable), thumbnails (up to 4), earlier, later, retake and
 * remove for the selected page in one row, Add another page, one signature checkbox and Send. Same bottom action bar as every driver
 * screen, so the thumb stays at the same place (SPEC 24.6).
 */
export function PagesScreen({
  pages,
  selectedId,
  onSelect,
  onMove,
  onRemove,
  onRetakePage,
  removedNotice,
  onUndo,
  signed,
  onSign,
  onAddPage,
  onSend,
  moment,
  sending,
  preparing,
  photoFailed,
  errorKey,
  full,
  sendable,
}: Props) {
  const t = useTranslations('field');
  const selected = pages.find((p) => p.id === selectedId) ?? pages[pages.length - 1];
  const index = selected ? pages.indexOf(selected) : -1;

  return (
    <FieldScreen
      compact
      bodyProps={{ 'data-testid': 'pages-screen' }}
      hint={
        !sendable ? (
          <p role="status" data-testid="send-hint" className="text-base leading-tight font-semibold text-warn">
            {t('sendHint')}
          </p>
        ) : undefined
      }
      secondary={
        <label className="flex min-h-12 items-center gap-3 text-base leading-tight font-semibold">
          <input
            type="checkbox"
            data-testid="signature-checkbox"
            required
            checked={signed}
            disabled={sending}
            onChange={(e) => onSign(e.target.checked)}
            className="h-7 w-7 shrink-0 accent-accent"
          />
          <span>{t(signatureTextKey(moment))}</span>
        </label>
      }
      primary={
        <Button onClick={onSend} disabled={sending || preparing || !sendable}>
          {t('sendCmr', { n: pages.length })}
        </Button>
      }
    >
      <h1 className="sr-only">{t('pagesHeading')}</h1>
      <PhotoStage
        key={selected?.id ?? 'none'}
        src={selected?.url ?? ''}
        alt={t('pageAlt', { n: index + 1 })}
        testId="pages-preview"
      >
        {selected ? (
          <p
            data-testid="page-label"
            className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-ink px-2 py-1 text-base leading-5 font-semibold text-surface"
          >
            {t('pageOf', { n: index + 1, total: pages.length })}
          </p>
        ) : null}
      </PhotoStage>
      {selected && selected.findings.length > 0 ? (
        <p className="text-base leading-5 text-warn">
          {t('pageQualityWarning', { reasons: findingReasons(selected.findings, (k) => t(k)) })}
        </p>
      ) : null}

      <ul className="grid grid-cols-4 gap-2">
        {pages.map((item, i) => (
          <li key={item.id} data-file-name={item.file.name} className="relative">
            <button
              type="button"
              onClick={() => onSelect(item.id)}
              aria-label={t('previewPage', { n: i + 1 })}
              aria-pressed={item.id === selected?.id}
              className={`relative block h-12 w-full overflow-hidden rounded-lg bg-surface ${
                item.id === selected?.id ? 'border-4 border-ink' : 'border-2 border-line'
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
              <img src={item.url} alt="" className="h-full w-full object-cover" />
              <span
                aria-hidden="true"
                className="absolute bottom-0 left-0 rounded-tr-md bg-ink px-1.5 text-base leading-5 font-semibold text-surface"
              >
                {i + 1}
              </span>
              {item.findings.length > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute top-0 right-0 rounded-bl-md bg-warn px-1.5 text-base leading-5 font-bold text-surface"
                >
                  !
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>

      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="secondary"
          block={false}
          className={ACTION}
          disabled={sending || index <= 0}
          onClick={() => onMove(index, -1)}
        >
          <ChevronLeft aria-hidden="true" size={22} />
          {t('moveEarlier')}
        </Button>
        <Button
          variant="secondary"
          block={false}
          className={ACTION}
          disabled={sending || index < 0 || index === pages.length - 1}
          onClick={() => onMove(index, 1)}
        >
          <ChevronRight aria-hidden="true" size={22} />
          {t('moveLater')}
        </Button>
        <Button
          variant="secondary"
          block={false}
          className={ACTION}
          disabled={sending || preparing || index < 0}
          onClick={onRetakePage}
        >
          <RotateCcw aria-hidden="true" size={22} />
          {t('retakePage')}
        </Button>
        <Button
          variant="destructive"
          block={false}
          className={ACTION}
          disabled={sending || index < 0}
          onClick={() => onRemove(index)}
        >
          <Trash2 aria-hidden="true" size={22} />
          {t('remove')}
        </Button>
      </div>

      {removedNotice ? (
        <div role="status" className="flex items-center justify-between gap-2 rounded-lg bg-panel px-3">
          <span className="text-base">{t('pageRemoved')}</span>
          <Button variant="secondary" block={false} onClick={onUndo}>
            {t('undo')}
          </Button>
        </div>
      ) : null}

      {full ? <p className="text-base text-ink-muted">{t('maxPages')}</p> : null}

      {photoFailed ? (
        <p role="alert" className="rounded-lg bg-bad-bg p-3 text-base text-bad">
          {t('photoFailed')}
        </p>
      ) : null}
      {errorKey ? (
        <p role="alert" className="rounded-lg bg-bad-bg p-3 text-base text-bad">
          {t(errorKey)}
        </p>
      ) : null}
      {preparing ? (
        <p role="status" className="flex items-center gap-2 text-base">
          <LoaderCircle aria-hidden="true" size={24} className="animate-spin" />
          {t('preparingPhoto')}
        </p>
      ) : null}

      <Button variant="secondary" onClick={onAddPage} disabled={full || sending || preparing}>
        <Camera aria-hidden="true" size={24} />
        {t('addPage')}
      </Button>
    </FieldScreen>
  );
}
