import type { CmrFields, Field, FieldSource } from './schema';

// One registry drives the confirm screen (key fields), the office detail (grouping, inline edit),
// the version diff, the validators and the wire mapper tests (RESEARCH Pattern 3).
// Boxes are mapped by meaning and Convention article, not by printed number (SPEC §8).

export type FieldType =
  | 'string'
  | 'number'
  | 'int'
  | 'date'
  | 'time'
  | 'country'
  | 'boolean'
  | 'plate'
  | 'enum'
  | 'list';

export type FieldGroup = 'parties' | 'places' | 'goods' | 'reservations' | 'signatures' | 'other';

export type FieldDef = {
  /** Leaf path; array items use `[]`, e.g. `goods[].packages`. */
  path: string;
  iruBox: string | null;
  legacyBox: string | null;
  article: string | null;
  type: FieldType;
  isKey: boolean;
  group: FieldGroup;
  editable: boolean;
  /** next-intl key (namespace `fields`); the path without `[]`. */
  labelKey: string;
  options?: readonly string[];
  /** Not a stored leaf: derived from goods lines (goods.packagesTotal, goods.weightTotalKg). */
  virtual?: boolean;
};

type Where = { iru: string | null; legacy: string | null; article: string | null; group: FieldGroup };
type Extra = { key?: boolean; editable?: boolean; options?: readonly string[]; virtual?: boolean };

const defs: FieldDef[] = [];

function def(path: string, where: Where, type: FieldType, extra: Extra = {}): void {
  defs.push({
    path,
    iruBox: where.iru,
    legacyBox: where.legacy,
    article: where.article,
    type,
    isKey: extra.key ?? false,
    group: where.group,
    editable: extra.editable ?? true,
    labelKey: `fields.${path.replace(/\[\]/g, '')}`,
    ...(extra.options ? { options: extra.options } : {}),
    ...(extra.virtual ? { virtual: true } : {}),
  });
}

function party(prefix: string, where: Where, key: { name?: boolean } = {}): void {
  def(`${prefix}.name`, where, 'string', { key: key.name });
  def(`${prefix}.address`, where, 'string');
  def(`${prefix}.postcode`, where, 'string');
  def(`${prefix}.city`, where, 'string');
  def(`${prefix}.countryIso2`, where, 'country');
}

function place(prefix: string, where: Where, key: { city?: boolean; country?: boolean } = {}): void {
  def(`${prefix}.address`, where, 'string');
  def(`${prefix}.postcode`, where, 'string');
  def(`${prefix}.city`, where, 'string', { key: key.city });
  def(`${prefix}.countryIso2`, where, 'country', { key: key.country });
}

const SENDER: Where = { iru: '1', legacy: '1', article: '6(1)(b)', group: 'parties' };
const CONSIGNEE: Where = { iru: '2', legacy: '2', article: '6(1)(e)', group: 'parties' };
const TAKING_OVER: Where = { iru: '3', legacy: '4', article: '6(1)(d)', group: 'places' };
const DELIVERY: Where = { iru: '4', legacy: '3', article: '6(1)(d)', group: 'places' };
const CARRIER: Where = { iru: '6', legacy: '16', article: '6(1)(c)', group: 'parties' };
const RESERVATIONS: Where = { iru: '8', legacy: '18', article: '8(2), 9(2)', group: 'reservations' };
const GOODS: Where = { iru: '10-15', legacy: '6-12', article: '6(1)(f-h), 22', group: 'goods' };
const OTHER_IND: Where = { iru: '18', legacy: null, article: '6(3)', group: 'other' };
const SENDER_SIG: Where = { iru: '22', legacy: '22', article: '5(1)', group: 'signatures' };
const CARRIER_SIG: Where = { iru: '23', legacy: '23', article: '5(1)', group: 'signatures' };
const RECEIPT: Where = { iru: '24', legacy: '24', article: '13(1), 30', group: 'signatures' };
const RECEIPT_RES: Where = { iru: '24', legacy: '24', article: '13(1), 30', group: 'reservations' };
const META: Where = { iru: null, legacy: null, article: null, group: 'other' };

party('sender', SENDER);
party('consignee', CONSIGNEE, { name: true });
place('takingOver.place', TAKING_OVER);
def('takingOver.date', TAKING_OVER, 'date');
def('takingOver.arrivalTime', TAKING_OVER, 'time');
def('takingOver.departureTime', TAKING_OVER, 'time');
place('delivery.place', DELIVERY, { city: true, country: true });
def('delivery.openingHours', DELIVERY, 'string');
def('senderInstructions', { iru: '5', legacy: '13', article: '6(1)(j), 6(2)', group: 'other' }, 'string');
party('carrier', CARRIER);
def('carrierReservations.present', RESERVATIONS, 'boolean', { key: true });
def('carrierReservations.text', RESERVATIONS, 'string');
def('carrierReservations.countersignedBySender', RESERVATIONS, 'boolean');
def('documentsHandedOver', { iru: '9', legacy: '5', article: '6(2)(g), 11', group: 'other' }, 'list');

def('goods[].marks', GOODS, 'string');
def('goods[].packages', GOODS, 'int');
def('goods[].packing', GOODS, 'string');
def('goods[].nature', GOODS, 'string');
def('goods[].statNo', GOODS, 'string');
def('goods[].grossWeightKg', GOODS, 'number');
def('goods[].grossWeightText', GOODS, 'string', { editable: false });
def('goods[].volumeM3', GOODS, 'number');
def('goods[].adr.unNumber', GOODS, 'string');
def('goods[].adr.class', GOODS, 'string');
def('goods[].adr.packingGroup', GOODS, 'string');
def('goods.packagesTotal', GOODS, 'int', { key: true, virtual: true });
def('goods.weightTotalKg', GOODS, 'number', { key: true, virtual: true });

def('agreements', { iru: '16', legacy: '19', article: '6(2)(d,f), 6(3)', group: 'other' }, 'string');
def('payments.payer', { iru: '17', legacy: '14, 20', article: '6(1)(i)', group: 'other' }, 'enum', {
  options: ['sender', 'consignee', 'other'],
});
def('payments.text', { iru: '17', legacy: '14, 20', article: '6(1)(i)', group: 'other' }, 'string');
def('otherIndications.tractorPlate', OTHER_IND, 'plate');
def('otherIndications.trailerPlate', OTHER_IND, 'plate');
def('otherIndications.customsDocNo', OTHER_IND, 'string');
def('otherIndications.dsvOrderRef', OTHER_IND, 'string', { key: true });
def('cashOnDelivery.amount', { iru: '19', legacy: '15', article: '6(2)(c), 21', group: 'other' }, 'number');
def('cashOnDelivery.currency', { iru: '19', legacy: '15', article: '6(2)(c), 21', group: 'other' }, 'string');
def('established.place', { iru: '21', legacy: '21', article: '6(1)(a)', group: 'places' }, 'string');
def('established.date', { iru: '21', legacy: '21', article: '6(1)(a)', group: 'places' }, 'date');

for (const [prefix, where] of [
  ['senderSignature', SENDER_SIG],
  ['carrierSignature', CARRIER_SIG],
] as const) {
  def(`${prefix}.present`, where, 'boolean');
  def(`${prefix}.stampPresent`, where, 'boolean');
  def(`${prefix}.signerName`, where, 'string');
  def(`${prefix}.signedAt`, where, 'string');
}
def('consigneeReceipt.present', RECEIPT, 'boolean', { key: true });
def('consigneeReceipt.stampPresent', RECEIPT, 'boolean', { key: true });
def('consigneeReceipt.signerName', RECEIPT, 'string');
def('consigneeReceipt.signedAt', RECEIPT, 'string');
def('consigneeReceipt.place', RECEIPT, 'string');
def('consigneeReceipt.date', RECEIPT, 'date', { key: true });
def('consigneeReceipt.arrivalTime', RECEIPT, 'time');
def('consigneeReceipt.departureTime', RECEIPT, 'time');
def('consigneeReceipt.reservationsPresent', RECEIPT_RES, 'boolean', { key: true });
def('consigneeReceipt.reservationsText', RECEIPT_RES, 'string');
def('consigneeReceipt.reservationsTextEn', RECEIPT_RES, 'string', { editable: false });

def('meta.cmrPrintedNumber', META, 'string');
def('meta.formLayout', META, 'enum', { options: ['IRU2007', 'LEGACY24', 'OTHER'], editable: false });
def('meta.languageDetected', META, 'string', { editable: false });
def('meta.documentType', META, 'enum', { options: ['cmr', 'other', 'unknown'], editable: false });

export const FIELD_REGISTRY: readonly FieldDef[] = defs;

const BY_PATH = new Map(defs.map((d) => [d.path, d]));

/** `goods[2].packages` to `goods[].packages`. */
export function toRegistryPath(path: string): string {
  return path.replace(/\[\d+\]/g, '[]');
}

export function lookupDef(path: string): FieldDef | undefined {
  return BY_PATH.get(toRegistryPath(path));
}

export const KEY_FIELD_PATHS: readonly string[] = [
  'otherIndications.dsvOrderRef',
  'consignee.name',
  'delivery.place.city',
  'delivery.place.countryIso2',
  'goods.packagesTotal',
  'goods.weightTotalKg',
  'consigneeReceipt.present',
  'consigneeReceipt.stampPresent',
  'consigneeReceipt.date',
  'carrierReservations.present',
  'consigneeReceipt.reservationsPresent',
];

/** Which `keyValues()` property belongs to a key field path. */
export const KEY_PROP_BY_PATH: Readonly<Record<string, keyof KeyValues>> = {
  'otherIndications.dsvOrderRef': 'dsvOrderRef',
  'consignee.name': 'consigneeName',
  'delivery.place.city': 'deliveryCity',
  'delivery.place.countryIso2': 'deliveryCountry',
  'goods.packagesTotal': 'packagesTotal',
  'goods.weightTotalKg': 'weightTotalKg',
  'consigneeReceipt.present': 'box24Signature',
  'consigneeReceipt.stampPresent': 'box24Stamp',
  'consigneeReceipt.date': 'box24Date',
  'carrierReservations.present': 'carrierReservations',
  'consigneeReceipt.reservationsPresent': 'consigneeReservations',
};

/** Key fields that belong to box 24 (consignee receipt); they only matter at delivery. */
export const BOX24_KEY_PATHS: ReadonlySet<string> = new Set([
  'consigneeReceipt.present',
  'consigneeReceipt.stampPresent',
  'consigneeReceipt.date',
  'consigneeReceipt.reservationsPresent',
]);

// --- path helpers ---------------------------------------------------------------------------

export type PathSegment = string | number;

export function splitPath(path: string): PathSegment[] {
  const out: PathSegment[] = [];
  for (const part of path.split('.')) {
    const m = /^([^[\]]*)((?:\[\d*\])*)$/.exec(part);
    if (!m) throw new Error(`Invalid path: ${path}`);
    if (m[1]) out.push(m[1]);
    for (const idx of (m[2] ?? '').matchAll(/\[(\d*)\]/g)) {
      if (idx[1] === '') throw new Error(`Path needs an index: ${path}`);
      out.push(Number(idx[1]));
    }
  }
  return out;
}

export function getAtPath(root: unknown, path: string): unknown {
  let cur: unknown = root;
  for (const seg of splitPath(path)) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string | number, unknown>)[seg];
  }
  return cur;
}

/** Sets a value at a path, creating nothing: parents must exist. Returns false if they do not. */
export function setAtPath(root: unknown, path: string, value: unknown): boolean {
  const segs = splitPath(path);
  const last = segs.pop();
  if (last === undefined) return false;
  let cur: unknown = root;
  for (const seg of segs) {
    if (cur === null || typeof cur !== 'object') return false;
    cur = (cur as Record<string | number, unknown>)[seg];
  }
  if (cur === null || typeof cur !== 'object') return false;
  (cur as Record<string | number, unknown>)[last] = value;
  return true;
}

export function isFieldShape(v: unknown): v is Field<unknown> {
  return (
    typeof v === 'object' &&
    v !== null &&
    'value' in v &&
    'confidence' in v &&
    'source' in v &&
    typeof (v as { confidence: unknown }).confidence === 'number'
  );
}

/** Every Field leaf with its concrete path (`goods[0].packages`) and its registry path. */
export function listLeaves(data: unknown): { path: string; registryPath: string; field: Field<unknown> }[] {
  const out: { path: string; registryPath: string; field: Field<unknown> }[] = [];
  const walk = (node: unknown, path: string) => {
    if (isFieldShape(node)) {
      out.push({ path, registryPath: toRegistryPath(path), field: node });
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, `${path}[${i}]`));
      return;
    }
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (k === 'assertions' || k === 'override') continue;
        walk(v, path ? `${path}.${k}` : k);
      }
    }
  };
  walk(data, '');
  return out;
}

// --- key values -----------------------------------------------------------------------------

export type KeyValue<T> = { value: T | null; confidence: number; source: FieldSource };

function combineSource(parts: Field<unknown>[]): FieldSource {
  const first = parts[0];
  if (!first) return 'absent';
  return parts.every((p) => p.source === first.source) ? first.source : 'typed';
}

function sumGoods(
  data: CmrFields,
  pick: (g: CmrFields['goods'][number]) => Field<number>,
  override: Field<number> | undefined,
): KeyValue<number> {
  if (override && override.value !== null) {
    return { value: override.value, confidence: override.confidence, source: override.source };
  }
  const present = data.goods.map(pick).filter((f) => f.value !== null);
  if (present.length === 0) return { value: null, confidence: 0, source: 'absent' };
  return {
    value: present.reduce((acc, f) => acc + (f.value ?? 0), 0),
    confidence: Math.min(...present.map((f) => f.confidence)),
    source: combineSource(present),
  };
}

export type KeyValues = {
  dsvOrderRef: KeyValue<string>;
  consigneeName: KeyValue<string>;
  deliveryCity: KeyValue<string>;
  deliveryCountry: KeyValue<string>;
  packagesTotal: KeyValue<number>;
  weightTotalKg: KeyValue<number>;
  box24Signature: KeyValue<boolean>;
  box24Stamp: KeyValue<boolean>;
  box24Date: KeyValue<string>;
  carrierReservations: KeyValue<boolean>;
  consigneeReservations: KeyValue<boolean>;
};

/**
 * The eleven key fields (SPEC §8). Packages and weight are sums over the goods lines, with the
 * minimum confidence of the summed leaves; a goods override (see edits.ts) wins over the sum.
 */
export function keyValues(data: CmrFields): KeyValues {
  const override = data.goods[0]?.override;
  return {
    dsvOrderRef: data.otherIndications.dsvOrderRef,
    consigneeName: data.consignee.name,
    deliveryCity: data.delivery.place.city,
    deliveryCountry: data.delivery.place.countryIso2,
    packagesTotal: sumGoods(data, (g) => g.packages, override?.packagesTotal),
    weightTotalKg: sumGoods(data, (g) => g.grossWeightKg, override?.weightTotalKg),
    box24Signature: data.consigneeReceipt.present,
    box24Stamp: data.consigneeReceipt.stampPresent,
    box24Date: data.consigneeReceipt.date,
    carrierReservations: data.carrierReservations.present,
    consigneeReservations: data.consigneeReceipt.reservationsPresent,
  };
}

/** Field at a concrete path (`goods[0].packages`) or the derived totals; undefined if absent. */
export function getField(data: CmrFields, path: string): Field<unknown> | undefined {
  if (path === 'goods.packagesTotal') return keyValues(data).packagesTotal;
  if (path === 'goods.weightTotalKg') return keyValues(data).weightTotalKg;
  const v = getAtPath(data, path);
  return isFieldShape(v) ? v : undefined;
}
