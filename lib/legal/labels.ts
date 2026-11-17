/**
 * The only source of legal and status wording (D-12, CLAUDE.md principle 5). Components ask for a
 * message KEY here and never write status text themselves. A scanned paper CMR is a "verified
 * digital copy"; digital output is "digital CMR (eCMR-ready)". The unit test fails the build if
 * any source or message file contains one of the forbidden claims below.
 */
import type { ChainFailure } from '@/lib/audit/types';

export type LegalOrigin = 'PAPER' | 'DIGITAL';

export function legalLabelKey(origin: LegalOrigin): 'legal.paperLabel' | 'legal.digitalLabel' {
  return origin === 'PAPER' ? 'legal.paperLabel' : 'legal.digitalLabel';
}

export function legalSublineKey(origin: LegalOrigin): 'legal.paperSubline' | 'legal.digitalSubline' {
  return origin === 'PAPER' ? 'legal.paperSubline' : 'legal.digitalSubline';
}

export function integrityKey(valid: boolean): 'legal.integrityPassed' | 'legal.integrityFailed' {
  return valid ? 'legal.integrityPassed' : 'legal.integrityFailed';
}

/** Message key (verify namespace) that says which integrity check failed (CR-01). */
export function failureKey(failure: ChainFailure): `failures.${ChainFailure}` {
  return `failures.${failure}`;
}

/** Route checker output is advisory (FR-R-06). The UI shows it through the message key. */
export const ROUTE_ADVISORY_EN = 'Advisory, not legal advice';

export function routeAdvisoryKey(): 'legal.routeAdvisory' {
  return 'legal.routeAdvisory';
}

export const TAMPER_NOTE_KEY = 'legal.tamperNote' as const;

/** Phrases that must never appear in code or message files (case-insensitive). */
export const FORBIDDEN_PHRASES = [
  'legally equivalent',
  'legally valid',
  'legally binding eCMR',
  'certified eFTI',
  'eFTI certified',
  'eFTI platform certified',
  'rechtlich gleichwertig',
  'rechtsgültig',
  'zertifizierte eFTI',
  // Dutch stems (machine-translated catalogue, D-10)
  'juridisch gelijkwaardig',
  'wettelijk geldig',
  'rechtsgeldig',
  'gecertificeerd efti',
  'gecertificeerde efti',
  // Polish stems (machine-translated catalogue, D-10)
  'prawnie równoważn',
  'prawnie wiążąc',
  'prawnie ważn',
  'certyfikowana platforma efti',
  'certyfikowany efti',
] as const;
