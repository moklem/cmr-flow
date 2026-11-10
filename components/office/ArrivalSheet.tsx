import type { SheetBlock } from '@/lib/office/capture-sheet';

type Props = {
  /** Staff-typed text. Rendered as React text nodes only, never inside the SVG string. */
  dsvOrderId: string;
  terminal: string;
  gate: string | null;
  /** SVG generated from our own arrival URL by qrSvg(). */
  svg: string;
  /** The four instruction blocks (en, de, nl, pl); only their first line (scan the code) is printed. */
  blocks: SheetBlock[];
  heading: string;
  orderLabel: string;
  terminalLabel: string;
  gateLabel: string;
  qrLabel: string;
};

/**
 * One A4 page for one truck visit: where to go (terminal, gate), the order, one large QR code (110 mm,
 * above the 8 px per module floor) and the scan instruction in four languages. The QR leads to the
 * driver page, which shows the same place again in the language of the driver.
 */
export function ArrivalSheet({
  dsvOrderId,
  terminal,
  gate,
  svg,
  blocks,
  heading,
  orderLabel,
  terminalLabel,
  gateLabel,
  qrLabel,
}: Props) {
  return (
    <section
      data-testid="arrival-sheet"
      className="mx-auto flex w-[186mm] max-w-full flex-col items-center gap-[6mm] bg-surface text-ink print:w-full"
    >
      <header className="text-center">
        <p className="text-xl font-semibold print:text-[14pt]">{heading}</p>
        <p className="mt-2 text-base font-semibold text-ink-muted print:text-[11pt]">{terminalLabel}</p>
        <h1 data-testid="sheet-terminal" className="text-4xl font-bold break-words print:text-[30pt] print:leading-tight">
          {terminal}
        </h1>
        {gate ? (
          <p data-testid="sheet-gate" className="mt-1 text-3xl font-bold print:text-[24pt]">
            {gateLabel} {gate}
          </p>
        ) : null}
        <p className="mt-3 text-lg print:text-[12pt]">
          {orderLabel}:{' '}
          <span data-testid="sheet-order" className="font-semibold">
            {dsvOrderId}
          </span>
        </p>
      </header>
      <div
        role="img"
        aria-label={qrLabel}
        data-testid="sheet-qr"
        className="w-[110mm] max-w-full [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
        // Generated from our own token URL by the qrcode library; no user text goes in here.
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      <ul className="grid w-full grid-cols-2 gap-[4mm]">
        {blocks.map((b) => (
          <li
            key={b.locale}
            lang={b.locale}
            className="rounded-lg border-2 border-ink p-[3mm] text-base font-semibold print:text-[11pt]"
          >
            {b.steps[0]}
          </li>
        ))}
      </ul>
    </section>
  );
}
