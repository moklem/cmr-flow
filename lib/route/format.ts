import type { RouteFlag, RouteReason } from './types';

// Pure mapping from the params stored in a route check result to ICU message values. The formatters
// are injected (Intl.DisplayNames and next-intl on the server, fakes in tests), so there is no country
// table and no locale handling in here.

export type ParamFormatters = {
  /** ISO 3166-1 alpha-2 code to a display name in the viewer's language. */
  country: (iso2: string) => string;
  /** YYYY-MM-DD to a display date. */
  date: (iso: string) => string;
};

export type IcuValues = Record<string, string | number>;

const DATE_KEYS = new Set(['date', 'inForceDate', 'checkedOn']);

function isCountryKey(key: string): boolean {
  return key === 'country' || key.endsWith('Country');
}

function mapParams(params: Record<string, string | number>, f: ParamFormatters): IcuValues {
  const out: IcuValues = {};
  for (const [key, value] of Object.entries(params)) {
    if (isCountryKey(key)) out[key] = f.country(String(value));
    else if (DATE_KEYS.has(key)) out[key] = f.date(String(value));
    else out[key] = value;
  }
  return out;
}

export function reasonParams(reason: Pick<RouteReason, 'params'>, f: ParamFormatters): IcuValues {
  return mapParams(reason.params, f);
}

export function flagParams(flag: Pick<RouteFlag, 'params'>, f: ParamFormatters): IcuValues {
  return mapParams(flag.params, f);
}
