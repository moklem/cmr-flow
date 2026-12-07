'use client';

import { CircleCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FieldRow } from '@/components/office/FieldRow';
import { FlagChip } from '@/components/office/FlagChip';
import { fieldLabel, type LabelTranslator } from '@/lib/cmr/field-label';
import { getField, lookupDef } from '@/lib/cmr/fields';
import type { CmrFields, Field } from '@/lib/cmr/schema';
import { confidenceTone } from '@/lib/cmr/tone';
import { flagFieldPaths } from '@/lib/validation/flag-fields';
import { FLAG_SEVERITY, type FlagCode } from '@/lib/validation/types';

export type StoredFlag = { code: string; field?: string; params?: Record<string, string | number> };

/** The values of the linked order, by field path (shown under "differs from order"). */
export type OrderValues = Partial<Record<string, string | number | null>>;

const ABSENT: Field<unknown> = { value: null, confidence: 0, source: 'absent' };

type Props = {
  cmrId: string;
  flags: StoredFlag[];
  /** Current version of the record; null while it is not readable. */
  data: CmrFields | null;
  canEdit: boolean;
  orderValues: OrderValues;
};

/**
 * Flags tab: every open flag with its chip, the detail text (flags.<CODE>.detail) and the fields it
 * is about, with value, confidence and the edit pencil, so the clerk does not have to search for them.
 * Client component so the "saved" message survives when an edit makes its flag disappear.
 */
export function FlagsTab({ cmrId, flags, data, canEdit, orderValues }: Props) {
  const t = useTranslations('office');
  const tf = useTranslations('flags');
  const tFields = useTranslations('fields');
  const [toast, setToast] = useState<string | null>(null);
  const labelT = tFields as unknown as LabelTranslator;
  const label = (path: string) => fieldLabel(path, labelT, (n) => t('record.goodsLine', { n }));

  function rowsOf(f: StoredFlag) {
    if (!data) return [];
    return flagFieldPaths(f).flatMap((path) => {
      const def = lookupDef(path);
      if (!def) return [];
      const field = getField(data, path) ?? ABSENT;
      // The English translation of a reservation only adds something when it exists and differs.
      if (path === 'consigneeReceipt.reservationsTextEn') {
        const original = getField(data, 'consigneeReceipt.reservationsText')?.value;
        if (!field.value || field.value === original) return [];
      }
      return [{ def, path, field }];
    });
  }

  return (
    <div>
      <div aria-live="polite" role="status" className="sticky top-2 z-10">
        {toast && (
          <p
            className="mb-3 inline-flex items-center gap-2 rounded-lg bg-ok-bg px-3 py-2 text-base font-semibold text-ok shadow"
            data-testid="flag-edit-toast"
          >
            <CircleCheck aria-hidden="true" size={20} />
            {toast}
          </p>
        )}
      </div>
      {flags.length === 0 ? (
        <p className="text-base">{t('record.noFlags')}</p>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="flag-list">
          {flags.map((f) => {
            const known = FLAG_SEVERITY[f.code as FlagCode] !== undefined;
            // The detail names the field by its label, never by the raw path (goods.packagesTotal).
            const rawField = String(f.params?.field ?? f.field ?? '');
            const rows = rowsOf(f);
            const paths = flagFieldPaths(f);
            const expected = f.code === 'DATA_MISMATCH' ? orderValues[rawField] : undefined;
            const title = known ? tf(`${f.code as FlagCode}.short`) : t('flagsTab.unknownFlag');
            return (
              <li key={f.code + rawField} className="rounded-lg bg-panel p-3 text-base">
                <FlagChip code={f.code} />
                <p className="mt-2">
                  {known
                    ? tf(`${f.code as FlagCode}.detail`, {
                        field: rawField ? label(rawField) : '',
                        publicId: String(f.params?.publicId ?? ''),
                      })
                    : t('flagsTab.unknownFlag')}
                </p>
                {rows.length > 0 ? (
                  <table
                    className="mt-3 w-full table-fixed border-collapse rounded-lg bg-surface text-left [&_td]:px-2 [&_th]:px-2"
                    aria-label={t('grid.tableLabel', { group: title })}
                  >
                    <colgroup>
                      <col className="w-[34%]" />
                      <col className="w-[28%]" />
                      <col className="w-[14%]" />
                      <col className="w-[16%]" />
                      <col className="w-[8%]" />
                    </colgroup>
                    <thead className="sr-only">
                      <tr>
                        <th scope="col">{t('grid.col.field')}</th>
                        <th scope="col">{t('grid.col.value')}</th>
                        <th scope="col">{t('grid.col.confidence')}</th>
                        <th scope="col">{t('grid.col.source')}</th>
                        <th scope="col">{t('grid.col.actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <FieldRow
                          key={r.path}
                          cmrId={cmrId}
                          def={r.def}
                          path={r.path}
                          label={label(r.path)}
                          field={r.field}
                          tone={confidenceTone(r.field.confidence, 'office', r.field.source)}
                          canEdit={canEdit}
                          onSaved={setToast}
                          scope={`flag-${f.code}`}
                        />
                      ))}
                    </tbody>
                  </table>
                ) : (
                  paths.length > 0 && (
                    <p className="mt-1 text-ink-muted">{t('flagsTab.fields', { fields: paths.map(label).join(', ') })}</p>
                  )
                )}
                {expected !== undefined && expected !== null && (
                  <p className="mt-2 font-semibold" data-testid="flag-order-value">
                    {t('flagsTab.orderValue', { value: String(expected) })}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
