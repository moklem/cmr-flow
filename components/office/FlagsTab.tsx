import { getTranslations } from 'next-intl/server';
import { FlagChip } from '@/components/office/FlagChip';
import { fieldLabel, type LabelTranslator } from '@/lib/cmr/field-label';
import { FLAG_SEVERITY, type FlagCode } from '@/lib/validation/types';

export type StoredFlag = { code: string; field?: string; params?: Record<string, string | number> };

/** Flags tab: every open flag with its chip and the detail text (flags.<CODE>.detail). */
export async function FlagsTab({ flags }: { flags: StoredFlag[] }) {
  const t = await getTranslations('office');
  const tf = await getTranslations('flags');
  const tFields = await getTranslations('fields');
  const labelT = tFields as unknown as LabelTranslator;
  const label = (path: string) => fieldLabel(path, labelT, (n) => t('record.goodsLine', { n }));

  if (flags.length === 0) return <p className="text-base">{t('record.noFlags')}</p>;

  return (
    <ul className="flex flex-col gap-3" data-testid="flag-list">
      {flags.map((f) => {
        const known = FLAG_SEVERITY[f.code as FlagCode] !== undefined;
        // The detail names the field by its label, never by the raw path (goods.packagesTotal).
        const rawField = String(f.params?.field ?? f.field ?? '');
        const listed = typeof f.params?.fields === 'string' ? f.params.fields.split(',').map((s) => s.trim()) : [];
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
            {listed.length > 0 && (
              <p className="mt-1 text-ink-muted">{t('flagsTab.fields', { fields: listed.map(label).join(', ') })}</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
