'use client';

import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { PanZoomImage } from '@/components/ui/PanZoomImage';

type Props = { src: string; alt: string; open: boolean; onClose: () => void };

const BTN =
  'inline-flex min-h-14 min-w-14 items-center justify-center rounded-lg border-2 border-white bg-black text-white disabled:opacity-40';

/**
 * Full-screen image viewer on a native modal <dialog> (focus trap and Escape come with it).
 * The pan/zoom itself lives in PanZoomImage: wheel and pinch zoom towards the pointer or pinch centre,
 * drag pans, double click / double tap toggles, plus visible + / - / Reset / Close buttons (56 px).
 * The image is mounted only while open, so every opening starts at fit.
 */
export function ZoomViewer({ src, alt, open, onClose }: Props) {
  const t = useTranslations('common');
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onCancel={onClose}
      aria-label={alt}
      className="m-0 h-dvh max-h-none w-dvw max-w-none overflow-hidden bg-black p-0 text-white backdrop:bg-black"
    >
      {open ? (
        <PanZoomImage
          key={src}
          src={src}
          alt={alt}
          className="h-full w-full"
          toolbarClassName="p-2"
          stageClassName="flex-1"
          buttonClassName={BTN}
          iconSize={28}
          toolbarEnd={
            <button type="button" className={BTN} aria-label={t('zoomClose')} onClick={onClose}>
              <X aria-hidden="true" size={28} />
            </button>
          }
        />
      ) : null}
    </dialog>
  );
}
