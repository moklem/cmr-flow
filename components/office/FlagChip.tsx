import { useTranslations } from 'next-intl';
import { Chip, type Tone } from '@/components/ui/Chip';
import { FLAG_SEVERITY, type FlagCode, type Severity } from '@/lib/validation/types';

const TONE: Record<Severity, Tone> = { block: 'bad', warn: 'warn', info: 'info' };

/** Flag chip: icon + short label, colour by severity (block red, warn amber, info blue). */
export function FlagChip({ code, compact = false, iconOnly = false }: { code: string; compact?: boolean; iconOnly?: boolean }) {
  const t = useTranslations('flags');
  const severity = FLAG_SEVERITY[code as FlagCode];
  // An unknown code (older data) still renders as plain text instead of throwing.
  if (!severity) return <Chip tone="info" compact={compact} iconOnly={iconOnly}>{code}</Chip>;
  return <Chip tone={TONE[severity]} compact={compact} iconOnly={iconOnly}>{t(`${code as FlagCode}.short`)}</Chip>;
}
