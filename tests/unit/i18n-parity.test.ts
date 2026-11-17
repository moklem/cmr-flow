import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * NFR-05 with D-09 and D-10: Dutch and Polish cover the driver-facing namespaces only (the office
 * stays EN and DE). NL and PL are machine-translated by Claude and have NOT been reviewed by a
 * native speaker. This test checks structure (keys, ICU arguments, plural forms, untranslated
 * values), not linguistic quality. It reads the files straight from messages/ and not through
 * loadMessages(), because loadMessages() deep-merges over EN and would hide every gap.
 */

type Json = { [k: string]: string | Json };

const LOCALES = ['nl', 'pl'] as const;
const NAMESPACES = ['field', 'status', 'verify', 'legal', 'common', 'arrival', 'captureSheet'] as const;

function load(locale: string, ns: string): Json {
  const file = path.resolve('messages', locale, `${ns}.json`);
  if (!fs.existsSync(file)) return {};
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Json;
}

function flatten(obj: Json, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') out[prefix + k] = v;
    else Object.assign(out, flatten(v, `${prefix}${k}.`));
  }
  return out;
}

/** Splits at top level commas only (ICU plural bodies nest braces). */
function icuArgs(message: string): string[] {
  const args = new Set<string>();
  let depth = 0;
  let start = -1;
  for (let i = 0; i < message.length; i++) {
    const c = message[i];
    if (c === '{') {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (c === '}') {
      depth--;
      if (depth === 0 && start >= 0) {
        const inner = message.slice(start, i);
        const name = inner.split(',')[0]!.trim();
        if (name) args.add(name);
        // Arguments used inside plural branches (for example {n} inside a branch) count too.
        for (const m of inner.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) args.add(m[1]!);
        start = -1;
      }
    }
  }
  return [...args].sort();
}

/** Values that are identical to EN by nature (names, fixed tokens, pure numbers or units). */
// Words spelled the same in English and Dutch or Polish (Later, Status, Contact) are listed too.
const SAME_AS_EN = new Set<string>(['CMR Flow', 'Email', 'CMR', 'QR', 'eCMR', 'OK', 'Status', 'System', 'Later', 'Contact: {value}']);
const allowSame = (value: string): boolean => SAME_AS_EN.has(value) || /^[\d\s.,:%+-]+$/.test(value);

describe.each(LOCALES)('driver catalogue parity: %s (machine-translated, unreviewed)', (locale) => {
  describe.each(NAMESPACES)('%s', (ns) => {
    const en = flatten(load('en', ns));
    const loc = flatten(load(locale, ns));

    it('has exactly the EN key set', () => {
      const missing = Object.keys(en).filter((k) => !(k in loc));
      const extra = Object.keys(loc).filter((k) => !(k in en));
      expect({ missing, extra }, `${locale}/${ns}.json`).toEqual({ missing: [], extra: [] });
    });

    it('keeps the ICU arguments of every key', () => {
      const bad: string[] = [];
      for (const [k, v] of Object.entries(en)) {
        const t = loc[k];
        if (t === undefined) continue;
        const a = icuArgs(v).join(',');
        const b = icuArgs(t).join(',');
        if (a !== b) bad.push(`${ns}.${k}: EN {${a}} vs ${locale} {${b}}`);
      }
      expect(bad).toEqual([]);
    });

    it('defines the right plural forms', () => {
      const bad: string[] = [];
      for (const [k, t] of Object.entries(loc)) {
        if (!/,\s*plural\s*,/.test(t)) continue;
        const forms = locale === 'pl' ? ['one', 'few', 'many', 'other'] : ['one', 'other'];
        for (const f of forms) {
          if (!new RegExp(`\\b${f}\\s*\\{`).test(t)) bad.push(`${ns}.${k}: plural form "${f}" missing`);
        }
      }
      expect(bad).toEqual([]);
    });

    it('has no value left in English', () => {
      const same: string[] = [];
      for (const [k, v] of Object.entries(en)) {
        const t = loc[k];
        if (t === undefined) continue;
        if (t === v && !allowSame(v)) same.push(`${ns}.${k}: "${v}"`);
      }
      expect(same).toEqual([]);
    });
  });

  it('keeps a plural-bearing EN string plural in the translation (field, status)', () => {
    for (const ns of ['field', 'status']) {
      const en = flatten(load('en', ns));
      const loc = flatten(load(locale, ns));
      for (const [k, v] of Object.entries(en)) {
        if (/,\s*plural\s*,/.test(v) && loc[k] !== undefined) {
          expect(loc[k], `${ns}.${k}`).toMatch(/,\s*plural\s*,/);
        }
      }
    }
  });
});
