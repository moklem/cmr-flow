// European number strings: "1.250,5", "1 250", "12,500 kg", "0,85". Pure.

// A number token: grouped ("1.250", "12 500", "1,250,500", optionally with a decimal tail) or plain.
const TOKEN =
  /[-+]?(?:\d{1,3}(?:[   '’.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)/;

/**
 * Parses the first number in a verbatim string, deciding the decimal separator from the text:
 * - both "." and ",": the last one is the decimal separator;
 * - one separator type used several times: thousands separators;
 * - one separator used once: thousands if exactly three digits follow and the integer part does
 *   not start with 0 ("1,250" is 1250, "12.5" is 12.5, "0,850" is 0.85);
 * - spaces, apostrophes and no-break spaces are always thousands separators.
 * Returns null when no number is found.
 */
export function parseEuropeanNumber(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = TOKEN.exec(s);
  if (!m) return null;

  const raw = m[0].replace(/[   '’]/g, '');
  const commas = (raw.match(/,/g) ?? []).length;
  const dots = (raw.match(/\./g) ?? []).length;

  let normalized: string;
  if (commas > 0 && dots > 0) {
    const decimalAt = Math.max(raw.lastIndexOf(','), raw.lastIndexOf('.'));
    const intPart = raw.slice(0, decimalAt).replace(/[.,]/g, '');
    normalized = `${intPart}.${raw.slice(decimalAt + 1)}`;
  } else if (commas + dots > 1) {
    normalized = raw.replace(/[.,]/g, '');
  } else if (commas + dots === 1) {
    const at = raw.search(/[.,]/);
    const intPart = raw.slice(0, at);
    const frac = raw.slice(at + 1);
    const unsigned = intPart.replace(/^[-+]/, '');
    const thousands = frac.length === 3 && !unsigned.startsWith('0');
    normalized = thousands ? `${intPart}${frac}` : `${intPart}.${frac}`;
  } else {
    normalized = raw;
  }

  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}
