import fs from 'node:fs';
import path from 'node:path';
import { cookies, headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { DEFAULT_LOCALE, LOCALE_COOKIE, isLocale, pickLocale, type Locale } from './locales';

type Messages = { [key: string]: string | Messages };

function isPlainObject(v: unknown): v is Messages {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function deepMerge(base: Messages, over: Messages): Messages {
  const out: Messages = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const current = out[key];
    out[key] = isPlainObject(current) && isPlainObject(value) ? deepMerge(current, value) : value;
  }
  return out;
}

/**
 * Every messages/{locale}/*.json file becomes a namespace keyed by its file stem. Each plan adds
 * its own namespace file, so parallel plans never edit the same file.
 */
function loadCatalog(locale: Locale): Messages {
  const dir = path.join(process.cwd(), 'messages', locale);
  if (!fs.existsSync(dir)) return {};
  const catalog: Messages = {};
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith('.json')) continue;
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    if (isPlainObject(parsed)) catalog[file.slice(0, -'.json'.length)] = parsed;
  }
  return catalog;
}

/** Locale catalog deep-merged over EN so NL/PL (and any missing key) fall back to English. */
export function loadMessages(locale: Locale): Messages {
  const en = loadCatalog(DEFAULT_LOCALE);
  return locale === DEFAULT_LOCALE ? en : deepMerge(en, loadCatalog(locale));
}

export default getRequestConfig(async () => {
  const cookieLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale: Locale = isLocale(cookieLocale)
    ? cookieLocale
    : pickLocale((await headers()).get('accept-language'));
  return { locale, messages: loadMessages(locale) };
});
