import { getFormatter, getTranslations } from 'next-intl/server';
import { HashValue } from '@/components/ui/HashValue';
import { versionDiff, type DiffEntry } from '@/lib/cmr/diff';
import { fieldLabel, type LabelTranslator } from '@/lib/cmr/field-label';
import { cmrFieldsSchema, type CmrFields } from '@/lib/cmr/schema';
import type { VersionEntry } from '@/lib/cmr/versions';

/**
 * Versions tab: newest first, each with its reason, actor, time, data fingerprint and the
 * field-level difference to the previous version. Old values are struck through in the bad tone
 * with the text prefix "was", new values use the ok tone with "now" (never colour alone).
 */
export async function VersionsTab({ versions }: { versions: VersionEntry[] }) {
  const t = await getTranslations('office');
  const tv = await getTranslations('verify');
  const tFields = await getTranslations('fields');
  const format = await getFormatter();
  const labelT = tFields as unknown as LabelTranslator;
  const label = (path: string) => fieldLabel(path, labelT, (n) => t('record.goodsLine', { n }));

  const show = (v: unknown): string => {
    if (v === null || v === undefined || v === '') return t('versions.empty');
    if (typeof v === 'boolean') return v ? t('versions.yes') : t('versions.no');
    if (Array.isArray(v)) return v.length ? v.join(', ') : t('versions.empty');
    return String(v);
  };

  const parsed: (CmrFields | null)[] = versions.map((v) => {
    const r = cmrFieldsSchema.safeParse(v.data);
    return r.success ? r.data : null;
  });

  const hashProps = { copyLabel: tv('copy'), copiedLabel: tv('copied'), showFullLabel: tv('showFull') };
  const newestNo = versions.at(-1)?.versionNo;

  return (
    <ol className="flex flex-col gap-6" data-testid="version-list">
      {versions
        .map((v, i) => ({ v, i }))
        .reverse()
        .map(({ v, i }) => {
          const next = parsed[i];
          const prev = i > 0 ? parsed[i - 1] : null;
          const diff: DiffEntry[] | null = next && prev ? versionDiff(prev, next) : null;
          const valueChanges = diff?.filter((d) => d.kind === 'value') ?? [];
          const metaChanges = diff?.filter((d) => d.kind === 'confidence') ?? [];
          return (
            <li key={v.versionNo} className="rounded-lg border border-line-soft p-4" data-testid="version-item">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h3 className="text-2xl font-semibold">{t('versions.version', { n: v.versionNo })}</h3>
                {v.versionNo === newestNo && (
                  <span className="rounded-full bg-info-bg px-3 text-base font-semibold text-info">{t('versions.current')}</span>
                )}
              </div>
              <p className="mt-1 text-base text-ink-muted">
                {t.has(`versions.reason.${v.reason}`) ? t(`versions.reason.${v.reason}`) : v.reason}
                {', '}
                {v.name
                  ? t('versions.byName', { role: tv(`roles.${v.role}`), name: v.name })
                  : t('versions.by', { role: tv(`roles.${v.role}`) })}
                {', '}
                {format.dateTime(v.at, { dateStyle: 'medium', timeStyle: 'short' })}
              </p>
              <div className="mt-2">
                <p className="text-base font-semibold">{t('versions.fingerprint')}</p>
                <HashValue value={v.dataHash} label={t('versions.version', { n: v.versionNo })} {...hashProps} />
              </div>

              <div className="mt-3" aria-label={t('versions.diffLabel', { n: v.versionNo })} role="group">
                {!next ? (
                  <p className="text-base">{t('versions.unreadable')}</p>
                ) : i === 0 ? (
                  <p className="text-base text-ink-muted">{t('versions.first')}</p>
                ) : diff === null ? (
                  <p className="text-base">{t('versions.unreadable')}</p>
                ) : valueChanges.length === 0 && metaChanges.length === 0 ? (
                  <p className="text-base text-ink-muted">{t('versions.noChanges')}</p>
                ) : (
                  <>
                    {valueChanges.length > 0 && (
                      <ul className="flex flex-col gap-2" data-testid="version-diff">
                        {valueChanges.map((d) => (
                          <li key={d.path} className="text-base">
                            <span className="block font-semibold">{label(d.path)}</span>
                            <del className="mr-3 text-bad line-through">{`${t('versions.was')} ${show(d.before)}`}</del>
                            <ins className="text-ok no-underline">{`${t('versions.now')} ${show(d.after)}`}</ins>
                          </li>
                        ))}
                      </ul>
                    )}
                    {metaChanges.length > 0 && (
                      <div className="mt-3">
                        <p className="text-base font-semibold">{t('versions.confidenceHeading')}</p>
                        <ul className="flex flex-col gap-1">
                          {metaChanges.map((d) => (
                            <li key={d.path} className="text-base">
                              {label(d.path)}
                              {': '}
                              {t('versions.confidenceChange', {
                                before: Math.round(d.beforeConfidence * 100),
                                after: Math.round(d.afterConfidence * 100),
                                beforeSource: t(`grid.source.${d.beforeSource}`),
                                afterSource: t(`grid.source.${d.afterSource}`),
                              })}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
              </div>
            </li>
          );
        })}
    </ol>
  );
}
