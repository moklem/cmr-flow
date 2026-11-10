import Link from 'next/link';
import { getFormatter, getTranslations } from 'next-intl/server';
import { Chip } from '@/components/ui/Chip';
import type { DeliveryView } from '@/lib/webhooks/log';

/** Every delivery with its status and every attempt (D-10, ROADMAP criterion 5). Server component. */
export async function DeliveryLog({ deliveries }: { deliveries: DeliveryView[] }) {
  const t = await getTranslations('admin.log');
  const format = await getFormatter();
  const when = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'medium' });

  return (
    <section data-testid="delivery-log" aria-labelledby="log-heading" className="mb-12">
      <h2 id="log-heading" className="mb-2 text-2xl font-semibold">
        {t('heading')}
      </h2>
      <p className="mb-4 max-w-prose">{t('intro')}</p>
      {deliveries.length === 0 ? (
        <p className="rounded-lg bg-panel p-6 text-xl font-semibold">{t('empty')}</p>
      ) : (
        <table className="w-full border-collapse text-left text-base">
          <thead>
            <tr className="border-b-2 border-ink">
              <th scope="col" className="py-2 pr-4">
                {t('table.time')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.event')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.record')}
              </th>
              <th scope="col" className="py-2 pr-4">
                {t('table.target')}
              </th>
              <th scope="col" className="py-2">
                {t('table.status')}
              </th>
            </tr>
          </thead>
          <tbody>
            {deliveries.map((d) => (
              <tr
                key={d.id}
                data-testid="delivery-row"
                data-event={d.event}
                data-status={d.status}
                className="border-b border-line-soft align-top"
              >
                <td className="py-3 pr-4 whitespace-nowrap">{when(d.createdAt)}</td>
                <td className="py-3 pr-4">
                  <code className="font-mono">{d.event}</code>
                </td>
                <td className="py-3 pr-4">
                  {d.cmrId && d.publicId ? (
                    <Link href={`/cmr/${d.cmrId}`} className="font-semibold underline">
                      {d.publicId}
                    </Link>
                  ) : (
                    <span className="text-ink-muted">{t('noRecord')}</span>
                  )}
                </td>
                <td className="py-3 pr-4 break-all">{d.target}</td>
                <td className="py-3">
                  <div className="flex flex-col items-start gap-2">
                    <Chip tone={d.status === 'delivered' ? 'ok' : d.status === 'failed' ? 'bad' : 'warn'}>
                      {d.status === 'pending' && d.attempts === 0 ? t('status.pendingFirst') : t(`status.${d.status}`)}
                    </Chip>
                    {d.status === 'pending' && d.attempts > 0 && (
                      <p className="text-base">
                        {t('attemptOf', { n: d.attempts, max: d.maxAttempts })}
                        {d.nextAttemptAt && (
                          <>
                            {', '}
                            {t('nextAttempt', { time: when(d.nextAttemptAt) })}
                          </>
                        )}
                      </p>
                    )}
                    {d.status === 'failed' && (
                      <p className="text-base">{t('attemptOf', { n: d.attempts, max: d.maxAttempts })}</p>
                    )}
                    {d.lastError && <p className="text-base break-words text-ink-muted">{t('lastError', { error: d.lastError })}</p>}
                    <details className="w-full" data-testid="delivery-attempts">
                      <summary className="inline-flex min-h-12 cursor-pointer items-center font-semibold underline">
                        {t('showAttempts', { count: d.attemptLog.length })}
                      </summary>
                      {d.attemptLog.length === 0 ? (
                        <p className="py-2 text-base">{t('noAttempts')}</p>
                      ) : (
                        <table className="mt-2 w-full border-collapse text-left text-base">
                          <thead>
                            <tr className="border-b border-ink">
                              <th scope="col" className="py-1 pr-3">
                                {t('attempt.no')}
                              </th>
                              <th scope="col" className="py-1 pr-3">
                                {t('attempt.time')}
                              </th>
                              <th scope="col" className="py-1 pr-3">
                                {t('attempt.http')}
                              </th>
                              <th scope="col" className="py-1 pr-3">
                                {t('attempt.duration')}
                              </th>
                              <th scope="col" className="py-1">
                                {t('attempt.error')}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {d.attemptLog.map((a) => (
                              <tr key={a.attemptNo} data-testid="delivery-attempt" className="border-b border-line-soft align-top">
                                <td className="py-1 pr-3">{a.attemptNo}</td>
                                <td className="py-1 pr-3 whitespace-nowrap">{when(a.at)}</td>
                                <td className="py-1 pr-3">{a.status ?? t('attempt.noResponse')}</td>
                                <td className="py-1 pr-3">{t('attempt.ms', { ms: a.durationMs })}</td>
                                <td className="py-1 break-words" data-testid="delivery-attempt-error">
                                  {a.error ?? t('attempt.ok')}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </details>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
