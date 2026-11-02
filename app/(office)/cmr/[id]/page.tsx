import Link from 'next/link';
import { getFormatter, getTranslations } from 'next-intl/server';
import { PageImages } from '@/components/office/PageImages';
import { RecordHeader } from '@/components/office/RecordHeader';
import type { ReviewStatusName } from '@/components/office/StatusChip';
import { requireOfficePage } from '@/lib/auth/dal';
import { prisma } from '@/lib/db';
import { FLAG_SEVERITY, type FlagCode } from '@/lib/validation/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type StoredFlag = { code: string; field?: string; params?: Record<string, string | number> };

function readFlags(value: unknown): StoredFlag[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (f): f is StoredFlag => typeof f === 'object' && f !== null && typeof (f as { code?: unknown }).code === 'string',
  );
}

export default async function RecordPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOfficePage('clerk');
  const { id } = await params;
  const t = await getTranslations('office');
  const tf = await getTranslations('flags');
  const format = await getFormatter();

  const record = await prisma.cmrRecord.findUnique({
    where: { id },
    select: {
      id: true,
      publicId: true,
      origin: true,
      captureMoment: true,
      reviewStatus: true,
      flags: true,
      flagCodes: true,
      orderRef: true,
      consigneeName: true,
      deliveryCity: true,
      capturedAt: true,
      decidedAt: true,
      decidedBy: true,
      rejectReason: true,
      files: {
        where: { kind: 'ORIGINAL_PAGE' },
        orderBy: { page: 'asc' },
        select: { id: true, page: true },
      },
    },
  });

  if (!record) {
    return (
      <>
        <p className="text-2xl font-semibold">{t('record.notFound')}</p>
        <Link href="/inbox" className="mt-4 inline-block font-semibold underline">
          {t('record.back')}
        </Link>
      </>
    );
  }

  const flags = readFlags(record.flags);
  const blocked = record.flagCodes.some((c) => FLAG_SEVERITY[c as FlagCode] === 'block');
  const none = t('record.notFilled');
  const rows: [string, string | null][] = [
    [t('record.orderRef'), record.orderRef],
    [t('record.consignee'), record.consigneeName],
    [t('record.deliveryCity'), record.deliveryCity],
    [t('record.moment'), record.captureMoment ? t(`moment.${record.captureMoment}`) : null],
    [t('record.origin'), t(`origin.${record.origin}`)],
    [t('record.captured'), format.dateTime(record.capturedAt, { dateStyle: 'medium', timeStyle: 'short' })],
  ];

  return (
    <>
      <Link href="/inbox" className="mb-4 inline-block text-base font-semibold underline">
        {t('record.back')}
      </Link>
      <RecordHeader
        id={record.id}
        publicId={record.publicId}
        status={record.reviewStatus as ReviewStatusName}
        flagCodes={record.flagCodes}
        blocked={blocked}
      />
      <div className="grid grid-cols-12 gap-8" style={{ minWidth: 960 }}>
        <div className="col-span-5 self-start lg:sticky lg:top-8">
          <PageImages pages={record.files.map((f) => ({ id: f.id, page: f.page ?? 0 }))} publicId={record.publicId} />
        </div>
        <div className="col-span-7 flex flex-col gap-8">
          <section aria-labelledby="details-h">
            <h2 id="details-h" className="mb-3 text-2xl font-semibold">
              {t('record.detailsHeading')}
            </h2>
            <dl className="grid grid-cols-[12rem_1fr] gap-x-4 gap-y-2 text-base">
              {rows.map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="font-semibold text-ink-muted">{label}</dt>
                  <dd className={value ? 'break-words' : 'font-semibold text-warn'}>{value ?? none}</dd>
                </div>
              ))}
              {record.decidedAt && (
                <div className="contents">
                  <dt className="font-semibold text-ink-muted">{t('record.decision')}</dt>
                  <dd>
                    {record.decidedBy === 'office' ? t('record.decidedByOffice') : t('record.decidedBySystem')},{' '}
                    {format.dateTime(record.decidedAt, { dateStyle: 'medium', timeStyle: 'short' })}
                  </dd>
                </div>
              )}
              {record.reviewStatus === 'REJECTED' && record.rejectReason && (
                <div className="contents">
                  <dt className="font-semibold text-ink-muted">{t('record.rejectReasonLabel')}</dt>
                  {/* Plain text only; React escapes it (T-01-51). */}
                  <dd className="break-words whitespace-pre-wrap" data-testid="reject-reason">
                    {record.rejectReason}
                  </dd>
                </div>
              )}
            </dl>
          </section>

          <section aria-labelledby="flags-h">
            <h2 id="flags-h" className="mb-3 text-2xl font-semibold">
              {t('record.flagsHeading')}
            </h2>
            {flags.length === 0 ? (
              <p>{t('record.noFlags')}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {flags.map((f) => {
                  const known = FLAG_SEVERITY[f.code as FlagCode] !== undefined;
                  return (
                    <li key={f.code + (f.field ?? '')} className="rounded-lg bg-panel p-3 text-base">
                      <span className="font-semibold">{known ? tf(`${f.code as FlagCode}.short`) : f.code}</span>
                      {known && (
                        <>
                          {': '}
                          {tf(`${f.code as FlagCode}.detail`, {
                            field: String(f.params?.field ?? f.field ?? ''),
                            publicId: String(f.params?.publicId ?? ''),
                          })}
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
