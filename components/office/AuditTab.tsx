import { OctagonAlert, ShieldCheck } from 'lucide-react';
import { getFormatter, getTranslations } from 'next-intl/server';
import type { ChainVerdict } from '@/lib/audit/types';
import type { HistoryEntry } from '@/lib/cmr/history';
import { failureKey } from '@/lib/legal/labels';

/**
 * Audit tab: the chain state computed by verifyRecord (not stored anywhere) and the real events
 * with role and profile name. A name that was redacted (FR-T-04) shows "Name removed".
 */
export async function AuditTab({ verdict, events }: { verdict: ChainVerdict; events: HistoryEntry[] }) {
  const t = await getTranslations('office');
  const tv = await getTranslations('verify');
  const format = await getFormatter();

  const broken = !verdict.valid && verdict.brokenAtSeq !== null;
  const ok = verdict.valid;

  return (
    <div>
      <p
        role="status"
        data-testid="chain-status"
        data-chain={ok ? 'valid' : 'invalid'}
        className={`mb-1 inline-flex items-center gap-2 rounded-lg px-3 py-2 text-base font-semibold ${
          ok ? 'bg-ok-bg text-ok' : 'bg-bad-bg text-bad'
        }`}
      >
        {ok ? <ShieldCheck aria-hidden="true" size={20} /> : <OctagonAlert aria-hidden="true" size={20} />}
        {ok
          ? t('audit.chainVerified', { n: verdict.entries })
          : broken
            ? t('audit.chainBroken', { n: verdict.brokenAtSeq ?? 0 })
            : t('audit.chainFailed')}
      </p>
      {!ok && verdict.failures.length > 0 && (
        <ul data-testid="chain-failures" className="mb-2 list-disc pl-6 text-base text-bad">
          {verdict.failures.map((f) => (
            <li key={f}>{tv(failureKey(f))}</li>
          ))}
        </ul>
      )}

      <div className="mt-4 overflow-x-auto">
        <table className="w-full border-collapse text-left text-base" aria-label={t('audit.tableLabel')}>
          <thead>
            <tr className="border-b-2 border-line bg-panel">
              <th scope="col" className="p-2 font-semibold">{t('audit.col.seq')}</th>
              <th scope="col" className="p-2 font-semibold">{t('audit.col.type')}</th>
              <th scope="col" className="p-2 font-semibold">{t('audit.col.role')}</th>
              <th scope="col" className="p-2 font-semibold">{t('audit.col.name')}</th>
              <th scope="col" className="p-2 font-semibold">{t('audit.col.time')}</th>
              <th scope="col" className="p-2 font-semibold">{t('audit.col.hash')}</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.seq} className="border-b border-line-soft" data-testid="audit-row">
                <td className="p-2 tabular-nums">{e.seq}</td>
                <td className="p-2">{tv.has(`eventTypes.${e.type}`) ? tv(`eventTypes.${e.type}`) : e.type}</td>
                <td className="p-2">{tv(`roles.${e.role}`)}</td>
                <td className="p-2">{e.name ?? tv('nameRemoved')}</td>
                <td className="p-2 whitespace-nowrap">
                  {format.dateTime(e.at, { dateStyle: 'medium', timeStyle: 'medium' })}
                </td>
                <td className="p-2 font-mono">{e.shortHash}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
