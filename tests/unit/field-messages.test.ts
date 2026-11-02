import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

type Json = { [k: string]: string | Json };

function flatten(obj: Json, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === 'string' ? [prefix + k] : flatten(v, `${prefix}${k}.`),
  );
}

function load(locale: string, file: string): Json {
  return JSON.parse(fs.readFileSync(path.resolve('messages', locale, file), 'utf8')) as Json;
}

describe('message catalogs', () => {
  const files = fs.readdirSync(path.resolve('messages/en')).filter((f) => f.endsWith('.json'));

  it.each(files)('DE has the same keys as EN in %s', (file) => {
    expect(flatten(load('de', file)).sort()).toEqual(flatten(load('en', file)).sort());
  });

  it('field strings carry the UI-SPEC copy', () => {
    const en = load('en', 'field.json');
    expect(en.momentDelivery).toBe('Delivery (signed by receiver)');
    expect(en.maxPages).toBe('Maximum 4 pages');
    expect(en.nameHelper).toBe('Typed once and saved on this phone. It is recorded with your photos.');
  });
});
