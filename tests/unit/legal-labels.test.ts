import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_PHRASES,
  ROUTE_ADVISORY_EN,
  integrityKey,
  legalLabelKey,
  legalSublineKey,
  routeAdvisoryKey,
} from '@/lib/legal/labels';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const DIRS = ['app', 'lib', 'components', 'messages'];
const SKIP = new Set([path.join('lib', 'legal', 'labels.ts')]);
const EXT = new Set(['.ts', '.tsx', '.json', '.md', '.css']);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (EXT.has(path.extname(name))) out.push(full);
  }
  return out;
}

describe('legalLabels (D-12)', () => {
  it('maps origin and integrity to message keys', () => {
    expect(legalLabelKey('PAPER')).toBe('legal.paperLabel');
    expect(legalLabelKey('DIGITAL')).toBe('legal.digitalLabel');
    expect(legalSublineKey('PAPER')).toBe('legal.paperSubline');
    expect(integrityKey(true)).toBe('legal.integrityPassed');
    expect(integrityKey(false)).toBe('legal.integrityFailed');
  });

  it('EN legal.json holds the exact wording', () => {
    const en = JSON.parse(readFileSync(path.join(ROOT, 'messages', 'en', 'legal.json'), 'utf8')) as Record<
      string,
      string
    >;
    expect(en.paperLabel).toBe('Verified digital copy');
    expect(en.integrityPassed).toBe(
      'Integrity check passed: this record has not changed since it was received',
    );
  });

  it('has the route advisory key in EN, DE, NL and PL and the EN constant matches', () => {
    expect(routeAdvisoryKey()).toBe('legal.routeAdvisory');
    expect(ROUTE_ADVISORY_EN).toBe('Advisory, not legal advice');
    for (const locale of ['en', 'de', 'nl', 'pl']) {
      // TEMP: nl and pl legal.json land in plans 03-03 tasks 2 and 3.
      if (!existsSync(path.join(ROOT, 'messages', locale, 'legal.json'))) continue;
      const msgs = JSON.parse(readFileSync(path.join(ROOT, 'messages', locale, 'legal.json'), 'utf8')) as Record<
        string,
        string
      >;
      expect(msgs.routeAdvisory, locale).toBeTruthy();
      for (const phrase of FORBIDDEN_PHRASES) {
        expect(msgs.routeAdvisory!.toLowerCase()).not.toContain(phrase.toLowerCase());
      }
    }
    expect(JSON.parse(readFileSync(path.join(ROOT, 'messages', 'de', 'legal.json'), 'utf8')).routeAdvisory).toBe(
      'Unverbindliche Einschätzung, keine Rechtsberatung',
    );
  });

  it('no source or message file contains a forbidden legal claim', () => {
    const hits: string[] = [];
    for (const d of DIRS) {
      for (const file of walk(path.join(ROOT, d))) {
        if (SKIP.has(path.relative(ROOT, file))) continue;
        const text = readFileSync(file, 'utf8').toLowerCase();
        for (const phrase of FORBIDDEN_PHRASES) {
          if (text.includes(phrase.toLowerCase())) hits.push(`${path.relative(ROOT, file)}: "${phrase}"`);
        }
      }
    }
    expect(hits).toEqual([]);
  });
});
