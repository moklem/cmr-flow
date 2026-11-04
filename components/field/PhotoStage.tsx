'use client';

import type { ReactNode } from 'react';
import { PanZoomImage } from '@/components/ui/PanZoomImage';

const BTN =
  'inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border-2 border-ink bg-surface text-ink disabled:opacity-40';

type Props = {
  src: string;
  alt: string;
  /** Test hook of the frame around the image. */
  testId: string;
  /** Overlays inside the frame (for example the page label). */
  children?: ReactNode;
};

/**
 * The photo on the phone: the whole photo at fit (object-contain), pinch / double tap / drag to look
 * closer, and +, - and reset buttons in the top right corner. It takes all the height that is left
 * on the screen, so the page itself never has to scroll (SPEC 24.7).
 */
export function PhotoStage({ src, alt, testId, children }: Props) {
  return (
    <div
      data-testid={testId}
      className="relative flex min-h-24 flex-1 flex-col overflow-hidden rounded-lg border-2 border-line bg-panel"
    >
      <PanZoomImage
        src={src}
        alt={alt}
        buttonClassName={BTN}
        iconSize={22}
        className="relative min-h-0 flex-1"
        stageClassName="flex-1"
        toolbarClassName="absolute top-2 right-2 z-10 rounded-lg bg-surface/90 p-1 [&>span]:hidden"
        imageTestId={`${testId}-image`}
      />
      {children}
    </div>
  );
}
