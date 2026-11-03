// Shared types for validation, matching and flags (SPEC §9.4, §9.6). Pure: no db imports.

export type Severity = 'info' | 'warn' | 'block';

export type FlagCode =
  | 'POD_INCOMPLETE'
  // POD_SIGNATURE_DISPUTED: no longer raised since 2026-11-03 (SPEC 24.4); kept so stored flags of
  // older records still render and filter. Do not remove while such records can exist.
  | 'POD_SIGNATURE_DISPUTED'
  | 'RESERVATIONS_LOADING'
  | 'RESERVATIONS_DELIVERY'
  | 'ORDER_UNMATCHED'
  | 'ORDER_SUGGESTED'
  | 'DATA_MISMATCH'
  | 'LOW_CONFIDENCE'
  | 'QUALITY_OVERRIDE'
  | 'EXTRACTION_FAILED'
  | 'EXTRACTION_PARTIAL'
  | 'NOT_A_CMR'
  | 'DUPLICATE_SUSPECTED';

export const FLAG_SEVERITY: Readonly<Record<FlagCode, Severity>> = {
  POD_INCOMPLETE: 'block',
  POD_SIGNATURE_DISPUTED: 'warn',
  RESERVATIONS_LOADING: 'warn',
  RESERVATIONS_DELIVERY: 'warn',
  ORDER_UNMATCHED: 'block',
  ORDER_SUGGESTED: 'warn',
  DATA_MISMATCH: 'warn',
  LOW_CONFIDENCE: 'warn',
  QUALITY_OVERRIDE: 'info',
  EXTRACTION_FAILED: 'block',
  EXTRACTION_PARTIAL: 'warn',
  NOT_A_CMR: 'block',
  // SPEC calls it soft, but success criterion 3 needs it in review and FR-B-20 blocks on warn.
  DUPLICATE_SUSPECTED: 'warn',
};

/** `message` is English for the API; the UI renders flags.* i18n keys from `code` and `params`. */
export type Flag = {
  code: FlagCode;
  severity: Severity;
  message: string;
  field?: string;
  params?: Record<string, string | number>;
};

/** A field-level validation finding. `path` is a concrete leaf path such as `goods[0].packages`. */
export type Issue = { path: string; code: string; message: string };
