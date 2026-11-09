import { Check, OctagonAlert } from 'lucide-react';
import { getFormatter, getTranslations } from 'next-intl/server';
import { HashValue } from '@/components/ui/HashValue';
import { Chip } from '@/components/ui/Chip';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { loadHistory } from '@/lib/cmr/history';
import { History } from './History';
import { resolveViewLink } from '@/lib/cmr/share-links';
import { prisma } from '@/lib/db';
import { failureKey, integrityKey, legalLabelKey, legalSublineKey, TAMPER_NOTE_KEY } from '@/lib/legal/labels';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NONE = '—';

export default async function VerifyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations();
  const format = await getFormatter();

  const link = await resolveViewLink(token);
  // One generic message for unknown, expired and revoked tokens: nothing leaks about which it was.
  const record = link
    ? await prisma.cmrRecord.findUnique({
        where: { id: link.cmrId },
        select: {
          id: true,
          publicId: true,
          origin: true,
          capturedAt: true,
          captureMoment: true,
          orderRef: true,
          consigneeName: true,
          deliveryCity: true,
          reviewStatus: true,
          currentVersion: true,
          files: {
            where: { kind: 'ORIGINAL_PAGE' },
            orderBy: { page: 'asc' },
            select: { id: true, page: true, sha256: true },
          },
        },
      })
    : null;

  if (!record) {
    return (
      <main className="mx-auto w-full max-w-[720px] px-4 pt-16 pb-16">
        <h1 className="text-2xl font-semibold">{t('verify.pageTitle')}</h1>
        <p className="mt-4 text-lg">{t('verify.invalidLink')}</p>
      </main>
    );
  }

  const [verdict, history, version] = await Promise.all([
    verifyRecord(record.id),
    loadHistory(record.id),
    record.currentVersion > 0
      ? prisma.cmrVersion.findUnique({
          where: { cmrId_versionNo: { cmrId: record.id, versionNo: record.currentVersion } },
          select: { versionNo: true, dataHash: true },
        })
      : null,
  ]);
  const hashProps = {
    copyLabel: t('verify.copy'),
    copiedLabel: t('verify.copied'),
    showFullLabel: t('verify.showFull'),
  };

  const details: [string, string][] = [
    [t('verify.receiptNumber'), record.publicId],
    [
      t('verify.capturedAt'),
      format.dateTime(record.capturedAt, { dateStyle: 'medium', timeStyle: 'short' }),
    ],
    [t('verify.moment'), record.captureMoment ? t(`verify.momentValue.${record.captureMoment}`) : NONE],
    [t('verify.orderRef'), record.orderRef ?? NONE],
    [t('verify.consignee'), record.consigneeName ?? NONE],
    [t('verify.deliveryCity'), record.deliveryCity ?? NONE],
    [t('verify.status'), t(`verify.statusValue.${record.reviewStatus}`)],
  ];

  return (
    <main className="mx-auto w-full max-w-[720px] px-4 pt-16 pb-16">
      <p className="text-base text-ink-muted">{t('common.appName')}</p>
      <h1 className="mt-1 text-2xl font-semibold">{t('verify.pageTitle')}</h1>

      <div className="mt-6 flex flex-col items-start gap-2">
        <Chip tone="info">{t(legalLabelKey(record.origin))}</Chip>
        <p className="text-base">{t(legalSublineKey(record.origin))}</p>
      </div>

      <section
        aria-label={t('verify.pageTitle')}
        className={`mt-6 flex items-start gap-3 rounded-lg p-4 ${verdict.valid ? 'bg-ok-bg text-ok' : 'bg-bad-bg text-bad'}`}
      >
        {verdict.valid ? (
          <Check aria-hidden="true" size={32} className="mt-1 shrink-0" />
        ) : (
          <OctagonAlert aria-hidden="true" size={32} className="mt-1 shrink-0" />
        )}
        <p className="text-[32px] leading-tight font-semibold">{t(integrityKey(verdict.valid))}</p>
      </section>
      {!verdict.valid && verdict.failures.length > 0 ? (
        <ul data-testid="integrity-failures" className="mt-3 list-disc pl-6 text-lg text-bad">
          {verdict.failures.map((f) => (
            <li key={f}>{t(`verify.${failureKey(f)}`)}</li>
          ))}
        </ul>
      ) : null}

      <section className="mt-12">
        <h2 className="text-2xl font-semibold">{t('verify.keyDetails')}</h2>
        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[max-content_1fr]">
          {details.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-base font-semibold text-ink-muted">{label}</dt>
              <dd className="text-lg">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="mt-12">
        <h2 className="text-2xl font-semibold">{t('verify.fingerprints')}</h2>
        <div className="mt-4 flex flex-col gap-4">
          <div>
            <p className="text-base font-semibold text-ink-muted">{t('verify.headHash')}</p>
            {verdict.headHash ? (
              <HashValue value={verdict.headHash} label={t('verify.headHash')} {...hashProps} />
            ) : (
              <p className="text-lg">{NONE}</p>
            )}
          </div>
          {version ? (
            <div>
              <p className="text-base font-semibold text-ink-muted">
                {t('verify.versionFingerprint', { n: version.versionNo })}
              </p>
              <HashValue
                value={version.dataHash}
                label={t('verify.versionFingerprint', { n: version.versionNo })}
                {...hashProps}
              />
            </div>
          ) : null}
          {record.files.map((f) => (
            <div key={f.id}>
              <p className="text-base font-semibold text-ink-muted">
                {t('verify.pageFingerprint', { n: f.page ?? 0 })}
              </p>
              <HashValue
                value={f.sha256}
                label={t('verify.pageFingerprint', { n: f.page ?? 0 })}
                {...hashProps}
              />
            </div>
          ))}
          <div>
            <p className="text-base font-semibold text-ink-muted">{t('verify.entriesChecked')}</p>
            <p className="text-lg">{verdict.entries}</p>
          </div>
        </div>
      </section>

      <section className="mt-12">
        <h2 className="text-2xl font-semibold">{t('verify.pages')}</h2>
        <ul className="mt-4 grid grid-cols-2 gap-4">
          {record.files.map((f) => (
            <li key={f.id}>
              {/* A plain img on purpose: next/image would re-encode, and the original bytes must be shown as stored. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/internal/files/${token}/${f.id}`}
                alt={t('verify.pageAlt', { n: f.page ?? 0 })}
                className="w-full rounded-lg border-2 border-line-soft"
                loading="lazy"
              />
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-12">
        <h2 className="text-2xl font-semibold">{t('verify.history')}</h2>
        <History entries={history} />
      </section>

      <p className="mt-12 text-base text-ink-muted">{t(TAMPER_NOTE_KEY)}</p>
    </main>
  );
}
