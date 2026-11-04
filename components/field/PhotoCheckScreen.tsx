'use client';

import { useTranslations } from 'next-intl';
import { FieldScreen } from '@/components/field/FieldScreen';
import { PhotoStage } from '@/components/field/PhotoStage';
import { findingReasons } from '@/components/field/finding-text';
import { Button } from '@/components/ui/Button';
import type { PageItem } from '@/lib/client/types';

type Props = {
  item: PageItem;
  /** 1-based page number, used in the accessible name of the photo. */
  pageNumber: number;
  ticked: boolean;
  onTick: (checked: boolean) => void;
  onNext: () => void;
  onRetake: () => void;
  busy: boolean;
};

const BULLETS = ['checkReqWhole', 'checkReqSharp', 'checkReqLight', 'checkReqCovered'] as const;

/**
 * Screen A, right after a photo passed (or was deliberately kept through) the automatic quality
 * gate: the WHOLE photo (object-contain) that can be zoomed and moved with fingers or the +, - and
 * reset buttons, the four quality requirements, one short motivating sentence and one per-photo
 * checkbox. The photo takes the space that is left, so the screen itself never scrolls (SPEC 24.7).
 */
export function PhotoCheckScreen({ item, pageNumber, ticked, onTick, onNext, onRetake, busy }: Props) {
  const t = useTranslations('field');

  return (
    <FieldScreen
      compact
      bodyProps={{ 'data-testid': 'photo-check', 'data-file-name': item.file.name }}
      secondary={
        <div className="flex min-h-12 items-center gap-2">
          <div className="min-w-0 flex-1">
            {!ticked ? (
              <p role="status" data-testid="check-hint" className="text-base leading-tight font-semibold text-warn">
                {t('checkHint')}
              </p>
            ) : null}
          </div>
          <Button variant="secondary" block={false} className="shrink-0 px-3" onClick={onRetake} disabled={busy}>
            {t('retakePhoto')}
          </Button>
        </div>
      }
      primary={
        <Button onClick={onNext} disabled={!ticked || busy}>
          {t('next')}
        </Button>
      }
    >
      <h1 className="text-base leading-6 font-semibold">{t('checkHeading')}</h1>
      <PhotoStage src={item.url} alt={t('pageAlt', { n: pageNumber })} testId="photo-preview" />
      {item.findings.length > 0 ? (
        <p className="text-base leading-5 text-warn">
          {t('pageQualityWarning', { reasons: findingReasons(item.findings, (k) => t(k)) })}
        </p>
      ) : null}
      <ul className="list-disc pl-6 text-base leading-5">
        {BULLETS.map((key) => (
          <li key={key}>{t(key)}</li>
        ))}
      </ul>
      <p className="text-base leading-5 text-ink-muted">{t('checkInfo')}</p>
      <label className="flex min-h-12 items-center gap-3 text-base leading-tight font-semibold">
        <input
          type="checkbox"
          data-testid="quality-checkbox"
          required
          checked={ticked}
          onChange={(e) => onTick(e.target.checked)}
          className="h-7 w-7 shrink-0 accent-accent"
        />
        <span>{t('checkConfirm')}</span>
      </label>
    </FieldScreen>
  );
}
