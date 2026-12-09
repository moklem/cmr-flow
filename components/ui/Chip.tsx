import { Check, Info, OctagonAlert, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

export type Tone = 'ok' | 'warn' | 'bad' | 'info';

const TONE: Record<Tone, { box: string; Icon: typeof Check }> = {
  ok: { box: 'bg-ok-bg text-ok', Icon: Check },
  warn: { box: 'bg-warn-bg text-warn', Icon: TriangleAlert },
  bad: { box: 'bg-bad-bg text-bad', Icon: OctagonAlert },
  info: { box: 'bg-info-bg text-info', Icon: Info },
};

/** Status is always icon plus text, never colour alone. `iconOnly` keeps the text for screen readers and tooltips only. */
export function Chip({ tone, children, compact = false, iconOnly = false }: { tone: Tone; children: ReactNode; compact?: boolean; iconOnly?: boolean }) {
  const { box, Icon } = TONE[tone];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full font-semibold ${compact ? 'px-2 py-0.5 text-sm' : 'px-3 py-1 text-base'} ${box}`}>
      <Icon aria-hidden="true" size={compact ? 16 : 20} strokeWidth={2} />
      <span className={iconOnly ? 'sr-only' : undefined}>{children}</span>
    </span>
  );
}
