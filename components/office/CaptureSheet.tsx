import type { SheetBlock } from '@/lib/office/capture-sheet';

type Props = {
  /** Admin-typed text. Rendered as a React text node only, never inside the SVG string (T-02-60). */
  label: string;
  /** SVG generated from our own capture URL by qrSvg(). */
  svg: string;
  blocks: SheetBlock[];
  heading: string;
  locationLabel: string;
  qrLabel: string;
};

/**
 * One A4 page: location label, one large QR code (110 mm wide, about 9 px per module at 96 dpi, above the
 * 8 px floor) and four instruction blocks (en, de, nl, pl) in a 2 by 2 grid.
 */
export function CaptureSheet({ label, svg, blocks, heading, locationLabel, qrLabel }: Props) {
  return (
    <section
      data-testid="capture-sheet"
      className="mx-auto flex w-[186mm] max-w-full flex-col items-center gap-[6mm] bg-surface text-ink print:w-full"
    >
      <header className="text-center">
        <p className="text-base font-semibold text-ink-muted print:text-[11pt]">{locationLabel}</p>
        <h1 data-testid="sheet-label" className="text-3xl font-bold break-words print:text-[26pt] print:leading-tight">
          {label}
        </h1>
        <p className="mt-1 text-xl font-semibold print:text-[14pt]">{heading}</p>
      </header>
      <div
        role="img"
        aria-label={qrLabel}
        data-testid="sheet-qr"
        className="w-[110mm] max-w-full [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
        // Generated from our own token URL by the qrcode library; no user text goes in here.
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      <div className="grid w-full grid-cols-2 gap-[4mm]">
        {blocks.map((b) => (
          <article
            key={b.locale}
            lang={b.locale}
            data-testid={`sheet-block-${b.locale}`}
            className="break-inside-avoid rounded-lg border-2 border-ink p-[3mm]"
          >
            <h2 className="text-lg font-bold print:text-[11pt]">
              {b.languageName}: {b.title}
            </h2>
            <ol className="mt-1 list-decimal pl-5 text-base print:text-[10pt] print:leading-snug">
              {b.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </article>
        ))}
      </div>
    </section>
  );
}
