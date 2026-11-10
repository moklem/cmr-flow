import { useTranslations } from 'next-intl';
import { Chip, type Tone } from '@/components/ui/Chip';

const TONE: Record<string, Tone> = { DIGITAL_OK: 'ok', PRINT_RECOMMENDED: 'warn', PRINT_REQUIRED: 'bad' };

/** Stored route verdict as icon plus text. No check, or stale unknown data, is calm muted text (D-07). */
export function RouteChip({ verdict }: { verdict: string | null }) {
  const t = useTranslations('route');
  const tone = verdict ? TONE[verdict] : undefined;
  if (!verdict || !tone) return <span className="text-base text-ink-muted">{t('chip.notChecked')}</span>;
  return <Chip tone={tone}>{t(`verdict.${verdict}` as 'verdict.DIGITAL_OK')}</Chip>;
}
