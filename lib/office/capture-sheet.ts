import { createTranslator } from 'next-intl';
import QRCode from 'qrcode';
import { loadMessages } from '@/i18n/request';
import { LOCALE_NAMES, LOCALES, type Locale } from '@/i18n/locales';

export type SheetBlock = {
  locale: Locale;
  languageName: string;
  title: string;
  steps: [string, string, string];
  scanHint: string;
};

type Loader = (locale: Locale) => ReturnType<typeof loadMessages>;

/**
 * The four instruction blocks of the printable sheet, in the fixed order en, de, nl, pl. They are shown
 * whatever language the viewer uses (D-16). `createTranslator` is used on purpose: the server-side translation helper with a locale argument
 * would ignore the requested locale in this setup because messages come from the request config.
 */
export function buildSheetBlocks(load: Loader = loadMessages): SheetBlock[] {
  return LOCALES.map((locale) => {
    const t = createTranslator({ locale, messages: load(locale), namespace: 'captureSheet' });
    return {
      locale,
      languageName: LOCALE_NAMES[locale],
      title: t('title'),
      steps: [t('step1'), t('step2'), t('step3')],
      scanHint: t('scanHint'),
    };
  });
}

/** QR code as an SVG string, error correction M, 4 module quiet zone. Only ever called with our own URL. */
export function qrSvg(url: string): Promise<string> {
  return QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 4 });
}
