import type { RouteFlag, RouteReason } from './types';

// English texts of SPEC 11.3 for the REST API (the UI uses next-intl keys). Country names come
// from Intl.DisplayNames, so there is no country table in code. The advisory wording itself lives
// in lib/legal.

let names: Intl.DisplayNames | undefined;

function countryName(code: string | number | undefined): string {
  const c = String(code ?? '');
  names ??= new Intl.DisplayNames(['en'], { type: 'region' });
  try {
    return names.of(c) ?? c;
  } catch {
    return c;
  }
}

export function reasonMessageEn(reason: RouteReason): string {
  const p = reason.params;
  switch (reason.ruleId) {
    case 'R1':
      return `${countryName(p.country)} is not (yet) a party to the e-CMR Protocol on ${p.date}. A paper CMR is needed.`;
    case 'R2':
      return `${countryName(p.country)} joins the e-CMR Protocol on ${p.inForceDate}.`;
    case 'R3':
      return `Transit through ${countryName(p.country)}: digital CMR accepted at roadside checks under Directive (EU) 2020/1057 (industry reading). Keep the PDF available offline.`;
    case 'R4':
      return `Transit through ${countryName(p.country)}, which is not a party.`;
    case 'R5':
      return 'Domestic transport: the CMR Convention does not apply (Art. 1); national rules decide.';
    case 'R6':
      return 'Dangerous goods: check ADR transport document requirements.';
    case 'R7':
      return 'Consignee does not accept a digital box 24.';
  }
}

export function flagMessageEn(flag: RouteFlag): string {
  switch (flag.id) {
    case 'F1':
      return 'Route crosses the EU external border: customs documents required.';
    case 'F2':
      return 'Route includes a ferry crossing.';
    case 'F3':
      return `Legal data last checked on ${flag.params.date}.`;
    case 'F4':
      return 'From 9 July 2027 EU authorities must accept eFTI data via certified platforms.';
  }
}
