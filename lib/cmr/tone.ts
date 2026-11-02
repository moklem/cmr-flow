import type { FieldSource } from './schema';

export const CONFIRM_THRESHOLD_DEFAULT = 0.85;

export type Tone = 'ok' | 'warn' | 'bad';

/**
 * One function for every surface (UI-SPEC, "Confidence mapping").
 * - confirm (phone): below the threshold the row is amber with an edit control, otherwise ok.
 * - office: >= 0.9 ok, >= 0.6 warn, below bad (SPEC §12).
 * A field the user or the office typed counts as 100 %, tone ok.
 */
export function confidenceTone(
  c: number,
  surface: 'confirm' | 'office',
  source?: FieldSource,
  threshold: number = CONFIRM_THRESHOLD_DEFAULT,
): Tone {
  if (source === 'user' || source === 'office') return 'ok';
  if (surface === 'confirm') return c < threshold ? 'warn' : 'ok';
  if (c >= 0.9) return 'ok';
  if (c >= 0.6) return 'warn';
  return 'bad';
}
