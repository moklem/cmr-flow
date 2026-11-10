import { ArrowLeft, OctagonAlert } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ArrivalSheet } from '@/components/office/ArrivalSheet';
import { PrintButton } from '@/components/office/PrintButton';
import { arrivalState } from '@/lib/arrivals/logic';
import { requireOfficePage } from '@/lib/auth/dal';
import { prisma } from '@/lib/db';
import { arrivalLink, orderExists } from '@/lib/office/arrivals';
import { buildSheetBlocks, qrSvg } from '@/lib/office/capture-sheet';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function ArrivalSheetPage({ params }: { params: Promise<{ token: string }> }) {
  await requireOfficePage('clerk');
  const { token } = await params;
  const t = await getTranslations('arrivals.sheet');
  const arrival = await prisma.arrival.findUnique({ where: { token } });

  const back = (
    <Link href="/arrivals" className="inline-flex min-h-12 items-center gap-2 text-base font-semibold underline print:hidden">
      <ArrowLeft aria-hidden="true" size={20} />
      {t('back')}
    </Link>
  );

  const state = arrival ? arrivalState(arrival) : null;
  if (!arrival || state !== 'active') {
    return (
      <>
        {back}
        <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg bg-bad-bg p-4 font-semibold text-bad">
          <OctagonAlert aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
          <span>{!arrival ? t('notFound') : state === 'revoked' ? t('revokedNotice') : t('expiredNotice')}</span>
        </div>
      </>
    );
  }

  const [svg, known] = await Promise.all([qrSvg(arrivalLink(arrival.token)), orderExists(arrival.dsvOrderId)]);
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 print:hidden">
        {back}
        <PrintButton label={t('print')} />
      </div>
      {!known && (
        <p
          role="status"
          data-testid="order-unknown"
          className="mb-6 flex items-start gap-2 rounded-lg bg-warn-bg p-3 text-base font-semibold text-warn print:hidden"
        >
          <OctagonAlert aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
          <span>{t('orderUnknown')}</span>
        </p>
      )}
      <ArrivalSheet
        dsvOrderId={arrival.dsvOrderId}
        terminal={arrival.terminal}
        gate={arrival.gate}
        svg={svg}
        blocks={buildSheetBlocks()}
        heading={t('heading')}
        orderLabel={t('orderLabel')}
        terminalLabel={t('terminalLabel')}
        gateLabel={t('gateLabel')}
        qrLabel={t('qrLabel', { order: arrival.dsvOrderId })}
      />
    </>
  );
}
