import { z } from 'zod';
import { setAtPath, getAtPath, isFieldShape } from './fields';
import {
  DOCUMENT_TYPES,
  FORM_LAYOUTS,
  PAYERS,
  emptyCmrFields,
  emptyGoodsLine,
  type CmrFields,
  type Field,
  type FieldSource,
} from './schema';

// The flat "wire" object the vision model fills (D-02, RESEARCH Pattern 4): compact, every
// property optional and nullable so a partial answer can be salvaged key by key (D-04).
// Only the key fields and the three signatures carry their own confidence as { v, c }.
// toCmrFields() builds the SPEC §8 Field<T> tree; toWire() is the inverse, used by the mock
// extraction client and fixture tooling.

type Kind = 'str' | 'num' | 'bool' | 'list' | 'enum';

/** One row per flat wire property: the wire name, the §8 leaf it fills and how to read it. */
const FLAT = [
  // parties
  { wire: 'senderName', path: 'sender.name', kind: 'str' },
  { wire: 'senderAddress', path: 'sender.address', kind: 'str' },
  { wire: 'senderPostcode', path: 'sender.postcode', kind: 'str' },
  { wire: 'senderCity', path: 'sender.city', kind: 'str' },
  { wire: 'senderCountry', path: 'sender.countryIso2', kind: 'str' },
  { wire: 'consigneeName', path: 'consignee.name', kind: 'str', key: true },
  { wire: 'consigneeAddress', path: 'consignee.address', kind: 'str' },
  { wire: 'consigneePostcode', path: 'consignee.postcode', kind: 'str' },
  { wire: 'consigneeCity', path: 'consignee.city', kind: 'str' },
  { wire: 'consigneeCountry', path: 'consignee.countryIso2', kind: 'str' },
  { wire: 'carrierName', path: 'carrier.name', kind: 'str' },
  { wire: 'carrierAddress', path: 'carrier.address', kind: 'str' },
  { wire: 'carrierPostcode', path: 'carrier.postcode', kind: 'str' },
  { wire: 'carrierCity', path: 'carrier.city', kind: 'str' },
  { wire: 'carrierCountry', path: 'carrier.countryIso2', kind: 'str' },
  // places and dates
  { wire: 'takingOverAddress', path: 'takingOver.place.address', kind: 'str' },
  { wire: 'takingOverPostcode', path: 'takingOver.place.postcode', kind: 'str' },
  { wire: 'takingOverCity', path: 'takingOver.place.city', kind: 'str' },
  { wire: 'takingOverCountry', path: 'takingOver.place.countryIso2', kind: 'str' },
  { wire: 'takingOverDate', path: 'takingOver.date', kind: 'str' },
  { wire: 'takingOverArrivalTime', path: 'takingOver.arrivalTime', kind: 'str' },
  { wire: 'takingOverDepartureTime', path: 'takingOver.departureTime', kind: 'str' },
  { wire: 'deliveryAddress', path: 'delivery.place.address', kind: 'str' },
  { wire: 'deliveryPostcode', path: 'delivery.place.postcode', kind: 'str' },
  { wire: 'deliveryCity', path: 'delivery.place.city', kind: 'str', key: true },
  { wire: 'deliveryCountry', path: 'delivery.place.countryIso2', kind: 'str', key: true },
  { wire: 'deliveryOpeningHours', path: 'delivery.openingHours', kind: 'str' },
  { wire: 'establishedPlace', path: 'established.place', kind: 'str' },
  { wire: 'establishedDate', path: 'established.date', kind: 'str' },
  // free text, documents, payments
  { wire: 'senderInstructions', path: 'senderInstructions', kind: 'str' },
  { wire: 'documentsHandedOver', path: 'documentsHandedOver', kind: 'list' },
  { wire: 'agreements', path: 'agreements', kind: 'str' },
  { wire: 'paymentsPayer', path: 'payments.payer', kind: 'enum', options: PAYERS },
  { wire: 'paymentsText', path: 'payments.text', kind: 'str' },
  { wire: 'codAmount', path: 'cashOnDelivery.amount', kind: 'num' },
  { wire: 'codCurrency', path: 'cashOnDelivery.currency', kind: 'str' },
  // box 18 and the DSV order reference
  { wire: 'tractorPlate', path: 'otherIndications.tractorPlate', kind: 'str' },
  { wire: 'trailerPlate', path: 'otherIndications.trailerPlate', kind: 'str' },
  { wire: 'customsDocNo', path: 'otherIndications.customsDocNo', kind: 'str' },
  { wire: 'dsvOrderRef', path: 'otherIndications.dsvOrderRef', kind: 'str', key: true },
  // reservations
  { wire: 'carrierReservationsPresent', path: 'carrierReservations.present', kind: 'bool', key: true },
  { wire: 'carrierReservationsText', path: 'carrierReservations.text', kind: 'str' },
  { wire: 'carrierReservationsCountersigned', path: 'carrierReservations.countersignedBySender', kind: 'bool' },
  { wire: 'consigneeReservationsPresent', path: 'consigneeReceipt.reservationsPresent', kind: 'bool', key: true },
  { wire: 'consigneeReservationsText', path: 'consigneeReceipt.reservationsText', kind: 'str' },
  { wire: 'consigneeReservationsTextEn', path: 'consigneeReceipt.reservationsTextEn', kind: 'str' },
  // signatures and stamps (22, 23, 24)
  { wire: 'senderSignaturePresent', path: 'senderSignature.present', kind: 'bool', key: true, sig: 'signature' },
  { wire: 'senderStampPresent', path: 'senderSignature.stampPresent', kind: 'bool', sig: 'stamp' },
  { wire: 'senderSignerName', path: 'senderSignature.signerName', kind: 'str' },
  { wire: 'senderSignedAt', path: 'senderSignature.signedAt', kind: 'str' },
  { wire: 'carrierSignaturePresent', path: 'carrierSignature.present', kind: 'bool', key: true, sig: 'signature' },
  { wire: 'carrierStampPresent', path: 'carrierSignature.stampPresent', kind: 'bool', sig: 'stamp' },
  { wire: 'carrierSignerName', path: 'carrierSignature.signerName', kind: 'str' },
  { wire: 'carrierSignedAt', path: 'carrierSignature.signedAt', kind: 'str' },
  { wire: 'consigneeSignaturePresent', path: 'consigneeReceipt.present', kind: 'bool', key: true, sig: 'signature' },
  { wire: 'consigneeStampPresent', path: 'consigneeReceipt.stampPresent', kind: 'bool', key: true, sig: 'stamp' },
  { wire: 'consigneeSignerName', path: 'consigneeReceipt.signerName', kind: 'str' },
  { wire: 'consigneeSignedAt', path: 'consigneeReceipt.signedAt', kind: 'str' },
  { wire: 'consigneeReceiptPlace', path: 'consigneeReceipt.place', kind: 'str' },
  { wire: 'consigneeReceiptDate', path: 'consigneeReceipt.date', kind: 'str', key: true },
  { wire: 'consigneeArrivalTime', path: 'consigneeReceipt.arrivalTime', kind: 'str' },
  { wire: 'consigneeDepartureTime', path: 'consigneeReceipt.departureTime', kind: 'str' },
  // document metadata
  { wire: 'documentType', path: 'meta.documentType', kind: 'enum', options: DOCUMENT_TYPES },
  { wire: 'formLayout', path: 'meta.formLayout', kind: 'enum', options: FORM_LAYOUTS },
  { wire: 'cmrPrintedNumber', path: 'meta.cmrPrintedNumber', kind: 'str' },
  { wire: 'languageDetected', path: 'meta.languageDetected', kind: 'str' },
] as const satisfies readonly {
  wire: string;
  path: string;
  kind: Kind;
  key?: true;
  sig?: 'signature' | 'stamp';
  options?: readonly string[];
}[];

export const WIRE_FLAT_PATHS: readonly string[] = FLAT.map((e) => e.path);

/** Goods line: wire name to the leaf path inside GoodsLine. */
const GOODS_MAP = [
  { wire: 'marks', path: 'marks', kind: 'str' },
  { wire: 'packages', path: 'packages', kind: 'num' },
  { wire: 'packing', path: 'packing', kind: 'str' },
  { wire: 'nature', path: 'nature', kind: 'str' },
  { wire: 'grossWeightText', path: 'grossWeightText', kind: 'str' },
  { wire: 'grossWeightKg', path: 'grossWeightKg', kind: 'num' },
  { wire: 'volumeM3', path: 'volumeM3', kind: 'num' },
  { wire: 'unNumber', path: 'adr.unNumber', kind: 'str' },
  { wire: 'adrClass', path: 'adr.class', kind: 'str' },
] as const;

/** Confidence given to a plain (non-key) wire value; the model did not report one. */
export const PLAIN_CONFIDENCE = 0.8;

// --- types ----------------------------------------------------------------------------------

type KindMap = { str: string; num: number; bool: boolean; list: string[] };
type Entry = (typeof FLAT)[number];
type ValueOf<E> = E extends { kind: 'enum'; options: readonly (infer O)[] }
  ? O
  : E extends { kind: infer K extends keyof KindMap }
    ? KindMap[K]
    : never;
type WireKey<V> = { v?: V | null; c?: number | null };
type WireFlat = {
  [E in Entry as E['wire']]?: (E extends { key: true } ? WireKey<ValueOf<E>> : ValueOf<E>) | null;
};
export type WireGoodsLine = {
  marks?: string | null;
  packages?: number | null;
  packing?: string | null;
  nature?: string | null;
  grossWeightText?: string | null;
  grossWeightKg?: number | null;
  volumeM3?: number | null;
  unNumber?: string | null;
  adrClass?: string | null;
};
export type Wire = WireFlat & {
  documentTypeConfidence?: number | null;
  goods?: WireGoodsLine[] | null;
  /** One confidence for all goods leaves (the model rarely reports it per cell). */
  goodsConfidence?: number | null;
  pageNotes?: string[] | null;
};

// --- zod schema -----------------------------------------------------------------------------

const conf = z.number().min(0).max(1).describe('confidence 0..1');

function scalar(e: { kind: Kind; options?: readonly string[] }): z.ZodType {
  switch (e.kind) {
    case 'str':
      return z.string();
    case 'num':
      return z.number();
    case 'bool':
      return z.boolean();
    case 'list':
      return z.array(z.string());
    case 'enum':
      return z.enum((e.options ?? []) as [string, ...string[]]);
  }
}

const shape: Record<string, z.ZodType> = {};
for (const e of FLAT as readonly {
  wire: string;
  kind: Kind;
  key?: true;
  options?: readonly string[];
}[]) {
  const inner = scalar(e);
  shape[e.wire] = e.key
    ? z.object({ v: inner.nullable().optional(), c: conf.nullable().optional() }).nullable().optional()
    : inner.nullable().optional();
}
shape.documentTypeConfidence = conf.nullable().optional();
shape.goods = z
  .array(
    z.object(
      Object.fromEntries(GOODS_MAP.map((g) => [g.wire, scalar(g).nullable().optional()])) as Record<
        string,
        z.ZodType
      >,
    ),
  )
  .nullable()
  .optional();
shape.goodsConfidence = conf.nullable().optional();
shape.pageNotes = z.array(z.string()).nullable().optional();

/** Per-key shapes, exported so the parser can salvage valid top-level keys one by one (D-04). */
export const wireShape: Readonly<Record<string, z.ZodType>> = shape;

export const wireSchema: z.ZodType<Wire> = z.object(shape) as unknown as z.ZodType<Wire>;

/** JSON Schema of the tool the model fills. Non-strict (RESEARCH Stop-Ship 3). */
export function wireJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(wireSchema) as Record<string, unknown>;
}

// --- mappers --------------------------------------------------------------------------------

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

function build(
  value: unknown,
  confidence: number | null | undefined,
  sig?: 'signature' | 'stamp',
): Field<unknown> {
  if (value === null || value === undefined) return { value: null, confidence: 0, source: 'absent' };
  const c = clamp01(typeof confidence === 'number' ? confidence : PLAIN_CONFIDENCE);
  let source: FieldSource = 'typed';
  if (sig === 'signature') source = value === true ? 'handwritten' : 'absent';
  if (sig === 'stamp') source = value === true ? 'stamp' : 'absent';
  return { value, confidence: c, source };
}

/** Wire answer to the SPEC §8 tree. Missing or null properties become { null, 0, 'absent' }. */
export function toCmrFields(wire: Wire): CmrFields {
  const out = emptyCmrFields();
  const w = wire as Record<string, unknown>;

  for (const e of FLAT as readonly {
    wire: string;
    path: string;
    key?: true;
    sig?: 'signature' | 'stamp';
  }[]) {
    const raw = w[e.wire];
    let value: unknown = null;
    let confidence: number | null = null;
    if (e.key) {
      const k = (raw ?? {}) as { v?: unknown; c?: number | null };
      value = k.v ?? null;
      confidence = k.c ?? null;
    } else {
      value = raw ?? null;
      if (e.wire === 'documentType') confidence = wire.documentTypeConfidence ?? null;
    }
    setAtPath(out, e.path, build(value, confidence, e.sig));
  }

  const goodsConfidence = wire.goodsConfidence ?? null;
  out.goods = (wire.goods ?? []).map((line) => {
    const g = emptyGoodsLine();
    for (const m of GOODS_MAP) {
      setAtPath(g, m.path, build((line as Record<string, unknown>)[m.wire], goodsConfidence));
    }
    return g;
  });
  return out;
}

function leaf(root: unknown, path: string): Field<unknown> {
  const v = getAtPath(root, path);
  if (!isFieldShape(v)) throw new Error(`Not a field leaf: ${path}`);
  return v;
}

/** Inverse of toCmrFields. Used only by the mock client and fixture tooling. */
export function toWire(data: CmrFields): Wire {
  const out: Record<string, unknown> = {};
  for (const e of FLAT as readonly { wire: string; path: string; key?: true }[]) {
    const f = leaf(data, e.path);
    out[e.wire] = e.key ? { v: f.value, c: f.confidence } : f.value;
  }
  const dt = data.meta.documentType;
  out.documentTypeConfidence = dt.value === null ? null : dt.confidence;

  const confs: number[] = [];
  out.goods = data.goods.map((line) => {
    const g: Record<string, unknown> = {};
    for (const m of GOODS_MAP) {
      const f = leaf(line, m.path);
      g[m.wire] = f.value;
      if (f.value !== null) confs.push(f.confidence);
    }
    return g;
  });
  out.goodsConfidence = confs.length > 0 ? Math.min(...confs) : null;
  out.pageNotes = [];
  return out as Wire;
}

