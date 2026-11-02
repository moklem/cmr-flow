import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIELD_REGISTRY } from '@/lib/cmr/fields';
import { fieldLabel, type LabelTranslator } from '@/lib/cmr/field-label';
import { searchOrders, textScore, type SearchableOrder } from '@/lib/cmr/order-search';

const order = (n: number, consignee: string, city: string, sender = 'Elbstrom Handelskontor Test GmbH'): SearchableOrder => ({
  id: `o${n}`,
  dsvOrderId: `DSV-RD-2026-1000${String(n).padStart(2, '0')}`,
  consigneeName: consignee,
  senderName: sender,
  deliveryCity: city,
  plannedPickupDate: new Date('2026-11-01T00:00:00Z'),
});

const ORDERS = [
  order(2, 'Wartha Hurtownia Test Sp. z o.o.', 'Poznań'),
  order(3, 'Flandre Metaux Test SARL', 'Lille', 'Ruhrstahl Zulieferer Test GmbH'),
  order(4, 'Isarland Wohnen Test GmbH', 'München'),
];

describe('searchOrders', () => {
  it('finds an order by a fragment of the consignee, case and diacritics ignored', () => {
    expect(searchOrders('WARTHA', ORDERS)[0]!.dsvOrderId).toBe('DSV-RD-2026-100002');
    expect(searchOrders('munchen', ORDERS)[0]!.dsvOrderId).toBe('DSV-RD-2026-100004');
  });

  it('finds an order by its number', () => {
    expect(searchOrders('100003', ORDERS)[0]).toMatchObject({ dsvOrderId: 'DSV-RD-2026-100003', score: 1 });
  });

  it('tolerates a typo', () => {
    expect(searchOrders('flandr metaus', ORDERS)[0]!.dsvOrderId).toBe('DSV-RD-2026-100003');
  });

  it('returns nothing for an unrelated query', () => {
    expect(searchOrders('qqqqqq', ORDERS)).toEqual([]);
  });

  it('returns at most 10 results, best first, ties by order number', () => {
    const many = Array.from({ length: 25 }, (_, i) => order(i, 'Test Consignee', 'Lille'));
    const res = searchOrders('test', many);
    expect(res).toHaveLength(10);
    expect(res.map((r) => r.dsvOrderId)).toEqual([...res.map((r) => r.dsvOrderId)].sort());
  });

  it('textScore is 0 for empty input', () => {
    expect(textScore('', 'abc')).toBe(0);
    expect(textScore('abc', null)).toBe(0);
  });
});

describe('field labels (fields namespace)', () => {
  const load = (locale: string) =>
    JSON.parse(fs.readFileSync(path.resolve('messages', locale, 'fields.json'), 'utf8')) as Record<string, unknown>;
  const translator = (messages: Record<string, unknown>): LabelTranslator => {
    const get = (key: string): string | undefined => {
      let cur: unknown = messages;
      for (const part of key.split('.')) {
        if (cur === null || typeof cur !== 'object') return undefined;
        cur = (cur as Record<string, unknown>)[part];
      }
      return typeof cur === 'string' ? cur : undefined;
    };
    const t = ((key: string) => get(key) ?? `MISSING:${key}`) as LabelTranslator;
    t.has = (key: string) => get(key) !== undefined;
    return t;
  };

  it.each(['en', 'de'])('%s has a label for every FIELD_REGISTRY entry', (locale) => {
    const t = translator(load(locale));
    for (const def of FIELD_REGISTRY) {
      const key = def.labelKey.replace(/^fields\./, '');
      expect(t.has(key), def.path).toBe(true);
      expect(t(key).trim().length, def.path).toBeGreaterThan(0);
    }
  });

  it('labels a goods line path with the line number and falls back to the raw path', () => {
    const t = translator(load('en'));
    expect(fieldLabel('goods[1].packages', t, (n) => `Goods line ${n}`)).toBe('Goods line 2: Number of packages');
    expect(fieldLabel('goods.packagesTotal', t, (n) => `Goods line ${n}`)).toBe('Packages (total)');
    expect(fieldLabel('something.unknown', t, (n) => `Goods line ${n}`)).toBe('something.unknown');
  });
});
