'use client';

import QRCode from 'qrcode';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

/** Error correction M and a 4-module quiet zone; black on white (UI-SPEC F8). */
export const QR_OPTIONS = { type: 'svg', errorCorrectionLevel: 'M', margin: 4 } as const;

export const SVG_DATA_PREFIX = 'data:image/svg+xml;utf8,';

type Props = {
  /** Path of the read-only VIEW record (`/v/{viewToken}`). Never the status token (T-01-59). */
  viewUrl: string;
};

/**
 * The QR code of the read-only verify page. The SVG is shown through an <img> with a data URL, so
 * nothing is injected into the DOM as HTML (T-01-61). The tapped link opens the same page.
 */
export function VerifyQr({ viewUrl }: Props) {
  const t = useTranslations('field');
  const [encoded, setEncoded] = useState<{ url: string; src: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const absolute = new URL(viewUrl, window.location.origin).href;
    QRCode.toString(absolute, QR_OPTIONS)
      .then((svg) => {
        if (!cancelled) setEncoded({ url: absolute, src: SVG_DATA_PREFIX + encodeURIComponent(svg) });
      })
      .catch(() => {
        if (!cancelled) setEncoded(null);
      });
    return () => {
      cancelled = true;
    };
  }, [viewUrl]);

  return (
    <a
      href={viewUrl}
      className="mx-auto flex w-fit flex-col items-center gap-2 rounded-lg border-2 border-line bg-white p-2"
    >
      <span className="block h-[max(8rem,min(14rem,calc(100dvh_-_30.5rem)))] w-[max(8rem,min(14rem,calc(100dvh_-_30.5rem)))] bg-white">
        {encoded ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            data-testid="verify-qr"
            data-encoded-url={encoded.url}
            src={encoded.src}
            alt={t('qrAlt')}
            width={224}
            height={224}
            className="h-[max(8rem,min(14rem,calc(100dvh_-_30.5rem)))] w-[max(8rem,min(14rem,calc(100dvh_-_30.5rem)))]"
          />
        ) : null}
      </span>
      <span className="text-base font-semibold text-ink underline">{t('qrCaption')}</span>
    </a>
  );
}
