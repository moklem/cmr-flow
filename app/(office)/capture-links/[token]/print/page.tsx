import { ArrowLeft, OctagonAlert } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { CaptureSheet } from '@/components/office/CaptureSheet';
import { PrintButton } from '@/components/office/PrintButton';
import { requireOfficePage } from '@/lib/auth/dal';
import { prisma } from '@/lib/db';
import { captureUrl } from '@/lib/office/capture-links';
import { buildSheetBlocks, qrSvg } from '@/lib/office/capture-sheet';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function CaptureSheetPage({ params }: { params: Promise<{ token: string }> }) {
  await requireOfficePage('clerk');
  const { token } = await params;
  const t = await getTranslations('captureLinks.sheet');
  const link = await prisma.captureLink.findUnique({
    where: { token },
    select: { token: true, label: true, revokedAt: true },
  });

  const back = (
    <Link
      href="/capture-links"
      className="inline-flex min-h-12 items-center gap-2 text-base font-semibold underline print:hidden"
    >
      <ArrowLeft aria-hidden="true" size={20} />
      {t('back')}
    </Link>
  );

  if (!link || link.revokedAt) {
    return (
      <>
        {back}
        <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg bg-bad-bg p-4 font-semibold text-bad">
          <OctagonAlert aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
          <span>{link ? t('revokedNotice') : t('notFound')}</span>
        </div>
      </>
    );
  }

  const svg = await qrSvg(captureUrl(link.token));
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 print:hidden">
        {back}
        <PrintButton label={t('print')} />
      </div>
      <CaptureSheet
        label={link.label}
        svg={svg}
        blocks={buildSheetBlocks()}
        heading={t('heading')}
        locationLabel={t('locationLabel')}
        qrLabel={t('qrLabel', { label: link.label })}
      />
    </>
  );
}
