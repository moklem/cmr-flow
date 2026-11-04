import { Check } from 'lucide-react';
import { getFormatter, getTranslations } from 'next-intl/server';
import type { StoredAttestation } from '@/lib/cmr/attestation';

/**
 * "Driver confirmed" block on the record page (SPEC 24.5). It shows the driver's claim
 * (photo readable and complete, CMR signed) with name, time and moment. It is a statement, not
 * evidence: when a delivery proof was attested as signed but the extraction found no signature
 * or stamp in box 24 (POD_INCOMPLETE), the mismatch is said plainly. Approval is not touched.
 */
export async function DriverAttestation({
  attestation,
  mismatch,
  origin,
}: {
  attestation: StoredAttestation | null;
  mismatch: boolean;
  origin: string;
}) {
  const t = await getTranslations('office');
  const format = await getFormatter();

  if (!attestation) {
    if (origin !== 'PAPER') return null;
    return (
      <section data-testid="driver-attestation" className="mb-6 rounded-lg border-2 border-ink p-4 text-base">
        <p className="text-ink-muted">{t('attestation.none')}</p>
      </section>
    );
  }

  const signedKey = attestation.moment === 'DELIVERY_POD' ? 'attestation.signedDelivery' : 'attestation.signedPickup';

  return (
    <section
      data-testid="driver-attestation"
      aria-labelledby="driver-attestation-h"
      className="mb-6 rounded-lg border-2 border-ink p-4 text-base"
    >
      <h2 id="driver-attestation-h" className="mb-2 text-xl font-semibold">
        {t('attestation.heading')}
      </h2>
      <ul className="flex flex-col gap-1">
        <li className="flex items-center gap-2">
          <Check aria-hidden className="size-5 shrink-0" />
          {t('attestation.quality')}
        </li>
        <li className="flex items-center gap-2">
          <Check aria-hidden className="size-5 shrink-0" />
          {t(signedKey)}
        </li>
      </ul>
      {/* Names are plain text; React escapes them. */}
      <p className="mt-2 break-words">
        {t('attestation.by', {
          name: attestation.actorName,
          time: format.dateTime(new Date(attestation.at), { dateStyle: 'medium', timeStyle: 'short' }),
          moment: t(`moment.${attestation.moment}`),
        })}
      </p>
      <p className="mt-1 text-ink-muted">{t('attestation.claimNote')}</p>
      {mismatch && (
        <p data-testid="attestation-mismatch" role="status" className="mt-3 rounded-lg bg-warn-bg p-3 font-semibold text-warn">
          {t('attestation.mismatch')}
        </p>
      )}
    </section>
  );
}
