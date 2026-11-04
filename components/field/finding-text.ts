import type { QualityReason } from '@/lib/client/quality';
import type { QualityFinding } from '@/lib/client/types';

/** Message keys (namespace field) of the quality reasons shown next to a kept photo. */
export const REASON_KEY = {
  blurry: 'qualityReasonBlurry',
  dark: 'qualityReasonDark',
  bright: 'qualityReasonBright',
  small: 'qualityReasonSmall',
} as const;

/** The reasons of a kept photo as one comma separated text; unknown reasons are shown as they are. */
export function findingReasons(findings: readonly QualityFinding[], t: (key: (typeof REASON_KEY)[QualityReason]) => string): string {
  return findings.map((f) => (f.reason in REASON_KEY ? t(REASON_KEY[f.reason as QualityReason]) : f.reason)).join(', ');
}
