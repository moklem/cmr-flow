'use client';

import { Info } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ConfirmFieldRow } from '@/components/field/ConfirmFieldRow';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { ZoomViewer } from '@/components/ui/ZoomViewer';
import type { ConfirmDraft } from '@/lib/client/confirm-draft';
import { isSameValue, type EditValue } from '@/lib/client/edit-input';
import type { CaptureStatus } from '@/lib/client/status-poll';
import { confirmPaths } from '@/lib/cmr/confirm-fields';
import { fieldLabel, type LabelTranslator } from '@/lib/cmr/field-label';
import { KEY_PROP_BY_PATH, lookupDef } from '@/lib/cmr/fields';
import { confidenceTone, CONFIRM_THRESHOLD_DEFAULT } from '@/lib/cmr/tone';

type Props = {
  status: CaptureStatus;
  draft: ConfirmDraft;
  onDraft: (next: ConfirmDraft) => void;
  submitting: boolean;
  error: 'confirmError' | null;
  onConfirm: () => void;
  /** "The receiver did not sign": opens the POD hint (F7). */
  onNotSigned: () => void;
};

const MOMENT_PATHS = {
  delivery_pod: 'DELIVERY_POD',
  pickup: 'PICKUP',
  terminal_arrival: 'TERMINAL_ARRIVAL',
} as const;

/** F6: the full page image (no box-24 crop, D-15) and only the key fields. */
export function ConfirmStep({ status, draft, onDraft, submitting, error, onConfirm, onNotSigned }: Props) {
  const t = useTranslations('field');
  const tFields = useTranslations('fields');
  const [pageIndex, setPageIndex] = useState(0);
  const [zoom, setZoom] = useState(false);

  const labelT = tFields as unknown as LabelTranslator;
  const moment = status.moment ? MOMENT_PATHS[status.moment] : null;
  const delivery = moment === 'DELIVERY_POD';
  const pages = status.pages.filter((p) => p.url);
  const current = pages[Math.min(pageIndex, Math.max(0, pages.length - 1))];
  const duplicate = status.flags.some((f) => f.code === 'DUPLICATE_SUSPECTED');

  const ackNeeded = delivery && draft.podAssertion !== 'not_signed';
  const canConfirm = !submitting && (!ackNeeded || draft.box24Acknowledged);

  const ref = status.match.orderRef ?? status.keyFields?.dsvOrderRef.value ?? null;
  const chip =
    status.match.status === 'MATCHED' ? (
      <Chip tone="ok">{ref ? t('orderMatched', { ref }) : t('orderMatchedNoRef')}</Chip>
    ) : status.match.status === 'SUGGESTED' ? (
      <Chip tone="info">{ref ? t('orderPossible', { ref }) : t('orderPossibleNoRef')}</Chip>
    ) : (
      <Chip tone="warn">{t('orderNone')}</Chip>
    );

  function setEdit(path: string, value: EditValue, stored: EditValue) {
    // Saving the value that is already stored is not an edit: the field keeps its extracted source.
    if (isSameValue(stored, value)) {
      dropEdit(path);
      return;
    }
    onDraft({ ...draft, edits: { ...draft.edits, [path]: value } });
  }
  function dropEdit(path: string) {
    const edits = { ...draft.edits };
    delete edits[path];
    onDraft({ ...draft, edits });
  }

  return (
    <section aria-labelledby="confirm-heading" className="flex flex-col gap-4">
      <h1 id="confirm-heading" className="text-2xl font-semibold">
        {t('confirmHeading')}
      </h1>
      <p className="text-lg">{t('confirmHelper')}</p>

      {current ? (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setZoom(true)}
            aria-label={t('zoomPage', { n: pageIndex + 1 })}
            className="block w-full overflow-hidden rounded-lg border-2 border-line bg-panel"
          >
            {/* The original bytes through the read-only file route; never a crop of box 24. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              data-testid="confirm-page-image"
              src={current.url ?? undefined}
              alt={t('pageAlt', { n: pageIndex + 1 })}
              className="h-auto w-full"
            />
          </button>
          <p className="text-base text-ink-muted">{t('confirmImageHint')}</p>
          {pages.length > 1 ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label={t('pageOf', { n: pageIndex + 1, total: pages.length })}>
              {pages.map((p, i) => (
                <Button
                  key={p.fileId}
                  variant={i === pageIndex ? 'primary' : 'secondary'}
                  block={false}
                  aria-pressed={i === pageIndex}
                  aria-label={t('pageSelect', { n: i + 1 })}
                  onClick={() => setPageIndex(i)}
                >
                  {i + 1}
                </Button>
              ))}
            </div>
          ) : null}
          <ZoomViewer
            src={current.url ?? ''}
            alt={t('pageAlt', { n: pageIndex + 1 })}
            open={zoom}
            onClose={() => setZoom(false)}
          />
        </div>
      ) : null}

      {delivery ? (
        <div className="flex flex-col gap-2">
          {draft.podAssertion === 'not_signed' ? null : (
            <label className="flex min-h-14 cursor-pointer items-start gap-3 rounded-lg border-2 border-line bg-surface p-3">
              <input
                type="checkbox"
                className="mt-1 h-6 w-6 shrink-0 accent-accent"
                checked={draft.box24Acknowledged}
                onChange={(e) => onDraft({ ...draft, box24Acknowledged: e.target.checked })}
              />
              <span className="text-lg">{t('box24Ack')}</span>
            </label>
          )}
          <Button variant="text" onClick={onNotSigned}>
            {t('didNotSign')}
          </Button>
        </div>
      ) : null}

      <div>{chip}</div>

      {duplicate ? (
        <p role="status" className="flex items-start gap-2 rounded-lg bg-info-bg p-3 text-lg text-info">
          <Info aria-hidden="true" size={24} className="mt-0.5 shrink-0" />
          {t('duplicateInfo')}
        </p>
      ) : null}

      <ul className="flex flex-col gap-3">
        {confirmPaths(moment).map((path) => {
          const def = lookupDef(path);
          const prop = KEY_PROP_BY_PATH[path];
          if (!def || !prop) return null;
          const kv = status.keyFields?.[prop];
          const edited = Object.hasOwn(draft.edits, path);
          const value = (edited ? draft.edits[path] : (kv?.value ?? null)) as EditValue;
          const tone = edited
            ? 'ok'
            : confidenceTone(kv?.confidence ?? 0, 'confirm', kv?.source, CONFIRM_THRESHOLD_DEFAULT);
          return (
            <ConfirmFieldRow
              key={path}
              label={fieldLabel(path, labelT, (n) => t('goodsLine', { n }))}
              def={def}
              value={value}
              tone={tone}
              edited={edited}
              onSave={(v) => setEdit(path, v, (kv?.value ?? null) as EditValue)}
              onDiscard={() => dropEdit(path)}
            />
          );
        })}
      </ul>

      {error ? (
        <p role="alert" className="rounded-lg bg-bad-bg p-4 text-lg text-bad">
          {t(error)}
        </p>
      ) : null}

      <div className="sticky bottom-0 -mx-4 flex flex-col gap-2 border-t-2 border-line-soft bg-surface px-4 py-3">
        <Button disabled={!canConfirm} aria-describedby={ackNeeded && !draft.box24Acknowledged ? 'ack-helper' : undefined} onClick={onConfirm}>
          {submitting ? t('confirming') : t('confirmSend')}
        </Button>
        {ackNeeded && !draft.box24Acknowledged ? (
          <p id="ack-helper" className="text-base text-ink-muted">
            {t('ackHelper')}
          </p>
        ) : null}
      </div>
    </section>
  );
}
