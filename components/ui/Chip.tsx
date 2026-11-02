import { Check, Info, OctagonAlert, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

export type Tone = 'ok' | 'warn' | 'bad' | 'info';

const TONE: Record<Tone, { box: string; Icon: typeof Check }> = {
  ok: { box: 'bg-ok-bg text-ok', Icon: Check },
  warn: { box: 'bg-warn-bg text-warn', Icon: TriangleAlert },
  bad: { box: 'bg-bad-bg text-bad', Icon: OctagonAlert },
  info: { box: 'bg-info-bg text-info', Icon: Info },
};

/** Status is always icon plus text, never colour alone. */
export function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  const { box, Icon } = TONE[tone];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-base font-semibold ${box}`}>
      <Icon aria-hidden="true" size={20} strokeWidth={2} />
      <span>{children}</span>
    </span>
  );
}
