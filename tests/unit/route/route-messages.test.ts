import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

type Tree = { [k: string]: string | Tree };

function load(locale: string, file: string): Tree {
  return JSON.parse(readFileSync(path.join(ROOT, 'messages', locale, `${file}.json`), 'utf8')) as Tree;
}

function keys(tree: Tree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([k, v]) =>
    typeof v === 'string' ? [`${prefix}${k}`] : keys(v, `${prefix}${k}.`),
  );
}

describe('route messages (FR-R-06)', () => {
  const en = load('en', 'route');
  const de = load('de', 'route');

  it('EN and DE have identical key sets', () => {
    expect(keys(de).sort()).toEqual(keys(en).sort());
  });

  it('has a text for every rule and flag', () => {
    const all = keys(en);
    for (const id of ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7']) expect(all).toContain(`reasons.${id}`);
    for (const id of ['F1', 'F2', 'F3', 'F4']) expect(all).toContain(`flags.${id}`);
  });

  it('keeps the same ICU placeholders in EN and DE', () => {
    const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const flat = (tree: Tree, prefix = ''): Record<string, string> =>
      Object.fromEntries(
        Object.entries(tree).flatMap(([k, v]) =>
          typeof v === 'string' ? [[`${prefix}${k}`, v]] : Object.entries(flat(v, `${prefix}${k}.`)),
        ),
      );
    const a = flat(en);
    const b = flat(de);
    for (const key of Object.keys(a)) expect(placeholders(b[key]!), key).toEqual(placeholders(a[key]!));
  });

  it('banners and reasons never claim legal status', () => {
    for (const tree of [en, de]) {
      const texts = [
        ...Object.values((tree.banner as Tree) ?? {}),
        ...Object.values((tree.reasons as Tree) ?? {}),
      ] as string[];
      for (const text of texts) {
        expect(text.toLowerCase()).not.toMatch(/legally|certified|equivalent|rechtlich|zertifiziert|gleichwertig/);
      }
    }
    expect((en.reasons as Tree).R3).toContain('industry reading');
  });

  it('has the audit event labels in EN and DE', () => {
    for (const locale of ['en', 'de']) {
      const verify = load(locale, 'verify') as { eventTypes: Record<string, string> };
      expect(verify.eventTypes.route_override, locale).toBeTruthy();
      expect(verify.eventTypes.route_checked, locale).toBeTruthy();
    }
  });
});
