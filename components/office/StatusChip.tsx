import { useTranslations } from 'next-intl';
import { Chip, type Tone } from '@/components/ui/Chip';

export type ReviewStatusName = 'NONE' | 'PROCESSING' | 'NEEDS_REVIEW' | 'APPROVED' | 'REJECTED';

const TONE: Record<ReviewStatusName, Tone> = {
  NONE: 'info',
  PROCESSING: 'info',
  NEEDS_REVIEW: 'warn',
  APPROVED: 'ok',
  REJECTED: 'bad',
};

/** Review status as icon + text (never colour alone). */
export function StatusChip({ status }: { status: ReviewStatusName }) {
  const t = useTranslations('office.status');
  return <Chip tone={TONE[status]}>{t(status)}</Chip>;
}
