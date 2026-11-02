import { describe, expect, it } from 'vitest';
import { pickLocale } from '@/i18n/locales';

describe('pickLocale', () => {
  it('falls back to en without a header or with unsupported languages', () => {
    expect(pickLocale(null)).toBe('en');
    expect(pickLocale('fr-FR,fr;q=0.9')).toBe('en');
  });

  it('honours q-values and region subtags', () => {
    expect(pickLocale('de-AT,de;q=0.9,en;q=0.5')).toBe('de');
    expect(pickLocale('fr;q=0.9,pl;q=0.8,en;q=0.1')).toBe('pl');
    expect(pickLocale('nl-BE,nl;q=0.8')).toBe('nl');
  });
});
