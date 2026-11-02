'use client';

import { CircleCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FieldRow } from '@/components/office/FieldRow';
import { fieldLabel, type LabelTranslator } from '@/lib/cmr/field-label';
import { FIELD_REGISTRY, getField, type FieldDef, type FieldGroup } from '@/lib/cmr/fields';
import { confidenceTone } from '@/lib/cmr/tone';
import type { CmrFields, Field } from '@/lib/cmr/schema';

const GROUP_ORDER: readonly FieldGroup[] = ['parties', 'places', 'goods', 'reservations', 'signatures', 'other'];

type Row = { def: FieldDef; path: string; field: Field<unknown> };

const ABSENT: Field<unknown> = { value: null, confidence: 0, source: 'absent' };

const isLine = (d: FieldDef) => d.path.startsWith('goods[].');

function rowsOf(data: CmrFields, defs: FieldDef[], line?: number): Row[] {
  return defs.map((def) => {
    const path = line === undefined ? def.path : def.path.replace('[]', `[${line}]`);
    return { def, path, field: getField(data, path) ?? ABSENT };
  });
}

/**
 * Registry-driven field grid (UI-SPEC O3): groups, labels and boxes all come from FIELD_REGISTRY, so
 * a field added to the registry appears here, on the phone confirm screen and in the diff at once.
 * Goods lines render as one small table each.
 */
export function FieldGrid({ cmrId, data, canEdit }: { cmrId: string; data: CmrFields; canEdit: boolean }) {
  const t = useTranslations('office');
  const tFields = useTranslations('fields');
  const [toast, setToast] = useState<string | null>(null);
  const labelT = tFields as unknown as LabelTranslator;
  const lineLabel = (n: number) => t('record.goodsLine', { n });
  const label = (path: string) => fieldLabel(path, labelT, lineLabel);

  function table(groupName: string, title: string | null, rows: Row[]) {
    return (
      <table className="w-full table-fixed border-collapse text-left" aria-label={t('grid.tableLabel', { group: title ?? groupName })}>
        <thead className="sr-only">
          <tr>
            <th scope="col">{t('grid.col.field')}</th>
            <th scope="col">{t('grid.col.value')}</th>
            <th scope="col">{t('grid.col.confidence')}</th>
            <th scope="col">{t('grid.col.source')}</th>
            <th scope="col">{t('grid.col.actions')}</th>
          </tr>
        </thead>
        <colgroup>
          <col className="w-[34%]" />
          <col className="w-[28%]" />
          <col className="w-[14%]" />
          <col className="w-[16%]" />
          <col className="w-[8%]" />
        </colgroup>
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
            />
          ))}
        </tbody>
      </table>
    );
  }

  return (
    <div>
      <div aria-live="polite" role="status" className="sticky top-2 z-10 min-h-6">
        {toast && (
          <p
            className="inline-flex items-center gap-2 rounded-lg bg-ok-bg px-3 py-2 text-base font-semibold text-ok shadow"
            data-testid="edit-toast"
          >
            <CircleCheck aria-hidden="true" size={20} />
            {toast}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-8">
        {GROUP_ORDER.map((group) => {
          const defs = FIELD_REGISTRY.filter((d) => d.group === group);
          const plain = defs.filter((d) => !isLine(d));
          const lineDefs = defs.filter(isLine);
          const title = t(`record.groups.${group}`);
          return (
            <section key={group} aria-labelledby={`group-${group}`}>
              <h3 id={`group-${group}`} className="mb-2 text-2xl font-semibold">
                {title}
              </h3>
              {plain.length > 0 && table(group, title, rowsOf(data, plain))}
              {lineDefs.length > 0 &&
                data.goods.map((_, i) => (
                  <div key={i} className="mt-4">
                    <h4 className="mb-1 text-base font-semibold">{lineLabel(i + 1)}</h4>
                    {table(`${group}-${i}`, `${title}, ${lineLabel(i + 1)}`, rowsOf(data, lineDefs, i))}
                  </div>
                ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
