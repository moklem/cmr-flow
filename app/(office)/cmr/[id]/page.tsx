import Link from 'next/link';
import { getFormatter, getTranslations } from 'next-intl/server';
import { AuditTab } from '@/components/office/AuditTab';
import { DriverAttestation } from '@/components/office/DriverAttestation';
import { DriverContact } from '@/components/office/DriverContact';
import { FieldGrid } from '@/components/office/FieldGrid';
import { FlagsTab, type StoredFlag } from '@/components/office/FlagsTab';
import { OrderPanel, type Candidate, type MatchStatusName } from '@/components/office/OrderPanel';
import { PageImages } from '@/components/office/PageImages';
import { RecordHeader } from '@/components/office/RecordHeader';
import { RouteTab } from '@/components/office/RouteTab';
import type { ReviewStatusName } from '@/components/office/StatusChip';
import { VersionsTab } from '@/components/office/VersionsTab';
import { requireOfficePage } from '@/lib/auth/dal';
import { readAttestation, signedClaimMismatch } from '@/lib/cmr/attestation';
import { verifyRecord } from '@/lib/cmr/chain-loader';
import { loadHistory } from '@/lib/cmr/history';
import { loadDriverContactForRecord } from '@/lib/office/driver-contact';
import { cmrFieldsSchema } from '@/lib/cmr/schema';
import { loadVersions } from '@/lib/cmr/versions';
import { prisma } from '@/lib/db';
import { toOrderLike } from '@/lib/validation/match';
import { FLAG_SEVERITY, type FlagCode } from '@/lib/validation/types';
import { RecordTabs, type RecordTab } from './RecordTabs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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
  const tr = await getTranslations('route');
  const format = await getFormatter();

  const record = await prisma.cmrRecord.findUnique({
    where: { id },
    select: {
      id: true,
      publicId: true,
      origin: true,
      meta: true,
      captureMoment: true,
      captureLinkToken: true,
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
      currentVersion: true,
      createdAt: true,
      pipelineState: true,
      matchStatus: true,
      matchScore: true,
      matchCandidates: true,
      orderId: true,
      routeCheck: true,
      routeVerdict: true,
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
  const attestation = readAttestation(record.meta);
  const mismatch = signedClaimMismatch({
    captureMoment: record.captureMoment,
    attestation,
    flagCodes: record.flagCodes,
  });
  const blocked = record.flagCodes.some((c) => FLAG_SEVERITY[c as FlagCode] === 'block');

  // The stored data of the current version drives the field grid. A record that is still being read
  // has none; an unreadable version is shown as such, never guessed.
  const currentRow =
    record.currentVersion > 0
      ? await prisma.cmrVersion.findUnique({
          where: { cmrId_versionNo: { cmrId: record.id, versionNo: record.currentVersion } },
          select: { data: true },
        })
      : null;
  const parsedData = currentRow ? cmrFieldsSchema.safeParse(currentRow.data) : null;
  const data = parsedData?.success ? parsedData.data : null;
  const editable = data !== null && record.reviewStatus !== 'PROCESSING' && record.reviewStatus !== 'NONE';

  const linkedRow = record.orderId
    ? await prisma.order.findUnique({
        where: { id: record.orderId },
        select: { id: true, dsvOrderId: true, plannedPickupDate: true, consignee: true, sender: true, deliveryPlace: true, tractorPlate: true, trailerPlate: true, goods: true },
      })
    : null;
  const linkedLike = linkedRow ? toOrderLike(linkedRow) : null;
  const candidates: Candidate[] = Array.isArray(record.matchCandidates)
    ? (record.matchCandidates as unknown[]).filter(
        (c): c is Candidate =>
          typeof c === 'object' &&
          c !== null &&
          typeof (c as Candidate).orderId === 'string' &&
          typeof (c as Candidate).dsvOrderId === 'string' &&
          typeof (c as Candidate).score === 'number',
      )
    : [];

  const [versions, history, verdict, driverContact] = await Promise.all([
    loadVersions(record.id),
    loadHistory(record.id),
    verifyRecord(record.id),
    loadDriverContactForRecord(record.id),
  ]);

  // D-15: a record shows where it came from. The link row is never deleted (revoke only), null for none.
  const captureLink = record.captureLinkToken
    ? await prisma.captureLink.findUnique({ where: { token: record.captureLinkToken }, select: { label: true } })
    : null;

  const rows: [string, string | null][] = [
    [t('record.moment'), record.captureMoment ? t(`moment.${record.captureMoment}`) : null],
    [t('record.origin'), t(`origin.${record.origin}`)],
    [t('record.captured'), format.dateTime(record.capturedAt, { dateStyle: 'medium', timeStyle: 'short' })],
    ...(record.captureLinkToken ? ([[t('record.capturePoint'), captureLink?.label ?? null]] as [string, string | null][]) : []),
  ];
  const none = t('record.notFilled');

  const tabs: RecordTab[] = [
    {
      id: 'fields',
      label: t('record.tabs.fields'),
      panel: (
        <>
          <OrderPanel
            cmrId={record.id}
            matchStatus={record.matchStatus as MatchStatusName}
            matchScore={record.matchScore}
            linked={
              linkedLike
                ? {
                    id: linkedLike.id,
                    dsvOrderId: linkedLike.dsvOrderId,
                    consigneeName: linkedLike.consigneeName,
                    deliveryCity: linkedLike.deliveryCity,
                  }
                : null
            }
            candidates={candidates}
            disabled={!editable}
          />
          {data ? (
            <FieldGrid cmrId={record.id} data={data} canEdit={editable} />
          ) : (
            <p className="rounded-lg bg-panel p-4 text-base">
              {currentRow ? t('versions.unreadable') : t('record.noData')}
            </p>
          )}
        </>
      ),
    },
    {
      id: 'flags',
      label: t('record.tabs.flags'),
      count: flags.length,
      panel: (
        <FlagsTab
          cmrId={record.id}
          flags={flags}
          data={data}
          canEdit={editable}
          orderValues={
            linkedLike
              ? {
                  'consignee.name': linkedLike.consigneeName,
                  'delivery.place.city': linkedLike.deliveryCity,
                  'goods.packagesTotal': linkedLike.packagesTotal,
                  'goods.weightTotalKg': linkedLike.weightTotalKg,
                }
              : {}
          }
        />
      ),
    },
    {
      id: 'route',
      label: tr('tab.label'),
      panel: <RouteTab cmrId={record.id} routeCheck={record.routeCheck} linkedToOrder={record.orderId !== null} />,
    },
    { id: 'versions', label: t('record.tabs.versions'), panel: <VersionsTab versions={versions} /> },
    { id: 'audit', label: t('record.tabs.audit'), panel: <AuditTab verdict={verdict} events={history} /> },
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
        autoApproved={
          record.reviewStatus === 'APPROVED' && record.decidedBy === 'system' ? { matchScore: record.matchScore } : null
        }
      />
      <DriverAttestation attestation={attestation} mismatch={mismatch} origin={record.origin} />
      <DriverContact contact={driverContact} />
      <div className="grid grid-cols-12 gap-8" style={{ minWidth: 960 }}>
        <div className="col-span-5 self-start lg:sticky lg:top-8">
          <PageImages pages={record.files.map((f) => ({ id: f.id, page: f.page ?? 0 }))} publicId={record.publicId} />
        </div>
        <div className="col-span-7 flex min-w-0 flex-col gap-8">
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
                    {record.decidedBy === 'office'
                      ? t('record.decidedByOffice')
                      : record.matchScore === null
                        ? t('record.decidedBySystem')
                        : t('record.decidedBySystemScore', { score: Math.round(record.matchScore * 100) })}
                    ,{' '}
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

          <RecordTabs tabs={tabs} label={t('record.tabsLabel')} />
        </div>
      </div>
    </>
  );
}
